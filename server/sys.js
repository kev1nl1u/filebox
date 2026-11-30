import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile, execFileSync } from 'node:child_process'
import { HttpError, idNames, mapLimit } from './util.js'
import { listContainers, inspectContainer, isLoginGate } from './docker.js'

// The server's vital signs, read straight from /proc and cgroup v2. A sampler
// keeps the last hour of machine-wide numbers in memory; services and
// processes are measured only while someone is looking.
function getconf(name, fallback) {
  try {
    const v = Number(execFileSync('getconf', [name], { encoding: 'utf8', timeout: 2000 }).trim())
    return v > 0 ? v : fallback
  } catch {
    return fallback
  }
}
const HZ = getconf('CLK_TCK', 100)
const PAGE = getconf('PAGESIZE', 4096)
const CORES = os.cpus().length || 1
const CG = '/sys/fs/cgroup'
const STEP = 2000
const KEEP = 1800 // one hour of samples

const tryRead = (p) => fs.readFile(p, 'utf8').catch(() => null)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const round1 = (n) => Math.round(n * 10) / 10

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 5000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
  })
}

// Results that several viewers may ask for at once: one computation, shared.
function shared(fn, ms) {
  let last = null
  let inflight = null
  return () => {
    if (last && Date.now() - last.at < ms) return Promise.resolve(last.value)
    inflight ??= fn().then((value) => {
      last = { at: Date.now(), value }
      return value
    }).finally(() => {
      inflight = null
    })
    return inflight
  }
}

// ---------- machine-wide counters ----------
function parseStat(text) {
  const out = { all: null, cores: [], btime: 0 }
  for (const line of text.split('\n')) {
    if (line.startsWith('cpu')) {
      const [name, ...v] = line.trim().split(/\s+/)
      const n = v.map(Number)
      // user nice system idle iowait irq softirq steal; guest time is already inside user.
      const t = { user: n[0] + n[1], system: n[2] + n[5] + n[6], idle: n[3], iowait: n[4], steal: n[7] || 0 }
      t.total = t.user + t.system + t.idle + t.iowait + t.steal
      if (name === 'cpu') out.all = t
      else out.cores.push(t)
    } else if (line.startsWith('btime ')) {
      out.btime = Number(line.slice(6)) * 1000
    }
  }
  return out
}

function cpuShare(a, b) {
  const dt = b.total - a.total
  if (!(dt > 0)) return { busy: 0, user: 0, system: 0, iowait: 0, steal: 0 }
  const p = (k) => Math.max(0, ((b[k] - a[k]) / dt) * 100)
  return { busy: Math.max(0, 100 - p('idle') - p('iowait')), user: p('user'), system: p('system'), iowait: p('iowait'), steal: p('steal') }
}

function parseMem(text) {
  const m = {}
  for (const line of text.split('\n')) {
    const i = line.indexOf(':')
    if (i > 0) m[line.slice(0, i)] = Number.parseInt(line.slice(i + 1), 10) * 1024
  }
  const total = m.MemTotal || 0
  const available = m.MemAvailable ?? m.MemFree ?? 0
  const free = m.MemFree ?? 0
  return {
    total, available, free,
    used: Math.max(0, total - available),
    cache: Math.max(0, available - free),
    shmem: m.Shmem || 0,
    swapTotal: m.SwapTotal || 0,
    swapUsed: Math.max(0, (m.SwapTotal || 0) - (m.SwapFree || 0)),
  }
}

// Real hardware only: veth pairs, bridges and loop devices have no "device" link.
let hw = { at: 0, nics: [], disks: [] }
async function hardware() {
  if (Date.now() - hw.at < 10 * 60 * 1000) return hw
  const withDevice = async (dir) => {
    const names = await fs.readdir(dir).catch(() => [])
    const out = []
    for (const n of names) if (await fs.access(`${dir}/${n}/device`).then(() => true, () => false)) out.push(n)
    return out
  }
  hw = { at: Date.now(), nics: await withDevice('/sys/class/net'), disks: await withDevice('/sys/block') }
  return hw
}

function parseNet(text, nics) {
  let rx = 0
  let tx = 0
  for (const line of text.split('\n').slice(2)) {
    const i = line.indexOf(':')
    if (i < 0 || !nics.includes(line.slice(0, i).trim())) continue
    const f = line.slice(i + 1).trim().split(/\s+/).map(Number)
    rx += f[0]
    tx += f[8]
  }
  return { rx, tx }
}

function parseDisk(text, disks) {
  let rd = 0
  let wr = 0
  let busyMs = 0
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/)
    if (f.length < 14 || !disks.includes(f[2])) continue
    rd += Number(f[5]) * 512
    wr += Number(f[9]) * 512
    busyMs += Number(f[12])
  }
  return { rd, wr, busyMs }
}

// ---------- sensors ----------
// hwmon chips (coretemp, k10temp, acpitz, nvme, drivetemp, GPUs...): temperatures in
// millidegrees, fans in RPM. Paths are found once; values are read every sample.
const CPU_CHIPS = ['coretemp', 'k10temp', 'zenpower', 'cpu_thermal', 'soc_thermal']
let sensorMap = { at: 0, list: [] }
async function sensorPaths() {
  if (Date.now() - sensorMap.at < 10 * 60 * 1000) return sensorMap.list
  const base = '/sys/class/hwmon'
  const list = []
  for (const d of await fs.readdir(base).catch(() => [])) {
    const dir = `${base}/${d}`
    const chip = ((await tryRead(`${dir}/name`)) || d).trim()
    for (const f of await fs.readdir(dir).catch(() => [])) {
      const m = /^(temp|fan)(\d+)_input$/.exec(f)
      if (!m) continue
      const label = ((await tryRead(`${dir}/${m[1]}${m[2]}_label`)) || '').trim()
      const crit = Number(await tryRead(`${dir}/${m[1]}${m[2]}_crit`)) || null
      const max = Number(await tryRead(`${dir}/${m[1]}${m[2]}_max`)) || null
      list.push({ kind: m[1], chip, label: label || `${m[1]}${m[2]}`, path: `${dir}/${f}`, crit, max })
    }
  }
  sensorMap = { at: Date.now(), list }
  return list
}

async function readSensors() {
  const temps = []
  const fans = []
  for (const sn of await sensorPaths()) {
    const raw = Number(await tryRead(sn.path))
    if (!Number.isFinite(raw)) continue
    if (sn.kind === 'temp') {
      if (raw <= -40000 || raw >= 150000) continue
      temps.push({ chip: sn.chip, label: sn.label, c: round1(raw / 1000),
        high: sn.max ? round1(sn.max / 1000) : null, crit: sn.crit ? round1(sn.crit / 1000) : null })
    } else fans.push({ chip: sn.chip, label: sn.label, rpm: raw })
  }
  // The CPU temperature: the package sensor, else the hottest core, else the x86_pkg_temp zone.
  const cpuTemps = temps.filter((t) => CPU_CHIPS.includes(t.chip))
  let cpu = cpuTemps.find((t) => /package|tctl|tdie/i.test(t.label))?.c
    ?? (cpuTemps.length ? Math.max(...cpuTemps.map((t) => t.c)) : null)
  if (cpu === null) {
    for (const z of await fs.readdir('/sys/class/thermal').catch(() => [])) {
      if (!z.startsWith('thermal_zone')) continue
      if (((await tryRead(`/sys/class/thermal/${z}/type`)) || '').trim() !== 'x86_pkg_temp') continue
      const v = Number(await tryRead(`/sys/class/thermal/${z}/temp`))
      if (Number.isFinite(v)) cpu = round1(v / 1000)
    }
  }
  return { cpu, temps, fans }
}

async function cpuFreq() {
  const out = []
  for (let i = 0; i < CORES; i++) {
    const v = Number(await tryRead(`/sys/devices/system/cpu/cpu${i}/cpufreq/scaling_cur_freq`))
    if (Number.isFinite(v) && v > 0) out.push(Math.round(v / 1000))
  }
  return out // MHz per core, empty when cpufreq is not exposed
}

async function powerSupplies() {
  const out = []
  for (const n of await fs.readdir('/sys/class/power_supply').catch(() => [])) {
    const dir = `/sys/class/power_supply/${n}`
    const type = ((await tryRead(`${dir}/type`)) || '').trim()
    if (type === 'Battery') {
      out.push({ name: n, type, capacity: Number(await tryRead(`${dir}/capacity`)) || null,
        status: ((await tryRead(`${dir}/status`)) || '').trim() })
    } else if (type === 'Mains') {
      out.push({ name: n, type, online: ((await tryRead(`${dir}/online`)) || '').trim() === '1' })
    }
  }
  return out
}

const psi = (text) => {
  const m = /^some avg10=([\d.]+)/m.exec(text || '')
  return m ? Number(m[1]) : null
}

// ---------- sampler ----------
const ring = { t: [], cpu: [], mem: [], rx: [], tx: [], rd: [], wr: [], temp: [] }
let prev = null
let latest = null
let btime = 0

async function sample() {
  const { nics, disks } = await hardware()
  const [stat, meminfo, netdev, diskstats, loadavg, uptime, pCpu, pMem, pIo] = await Promise.all([
    fs.readFile('/proc/stat', 'utf8'), fs.readFile('/proc/meminfo', 'utf8'), tryRead('/proc/net/dev'),
    tryRead('/proc/diskstats'), fs.readFile('/proc/loadavg', 'utf8'), fs.readFile('/proc/uptime', 'utf8'),
    tryRead('/proc/pressure/cpu'), tryRead('/proc/pressure/memory'), tryRead('/proc/pressure/io'),
  ])
  const [sensors, freq, power] = await Promise.all([
    readSensors().catch(() => ({ cpu: null, temps: [], fans: [] })), cpuFreq().catch(() => []), powerSupplies().catch(() => []),
  ])
  const raw = { at: Date.now(), cpu: parseStat(stat), net: parseNet(netdev || '', nics), disk: parseDisk(diskstats || '', disks) }
  btime = raw.cpu.btime || btime
  if (prev) {
    const dt = Math.max(0.001, (raw.at - prev.at) / 1000)
    const rate = (a, b) => Math.max(0, (b - a) / dt)
    const cpu = cpuShare(prev.cpu.all, raw.cpu.all)
    const [l1, l5, l15, tasks] = loadavg.trim().split(/\s+/)
    const [running, threads] = (tasks || '0/0').split('/').map(Number)
    latest = {
      t: raw.at,
      cpu: {
        busy: round1(cpu.busy), user: round1(cpu.user), system: round1(cpu.system), iowait: round1(cpu.iowait), steal: round1(cpu.steal),
        cores: raw.cpu.cores.map((c, i) => round1(cpuShare(prev.cpu.cores[i] || c, c).busy)),
      },
      load: [Number(l1), Number(l5), Number(l15)],
      tasks: { running, threads },
      mem: parseMem(meminfo),
      net: { rx: Math.round(rate(prev.net.rx, raw.net.rx)), tx: Math.round(rate(prev.net.tx, raw.net.tx)), rxTotal: raw.net.rx, txTotal: raw.net.tx, nics },
      disk: {
        rd: Math.round(rate(prev.disk.rd, raw.disk.rd)), wr: Math.round(rate(prev.disk.wr, raw.disk.wr)),
        busy: round1(Math.min(100, rate(prev.disk.busyMs, raw.disk.busyMs) / 10 / Math.max(1, disks.length))),
        rdTotal: raw.disk.rd, wrTotal: raw.disk.wr, disks,
      },
      psi: { cpu: psi(pCpu), mem: psi(pMem), io: psi(pIo) },
      uptime: Math.round(Number(uptime.split(' ')[0]) * 1000),
      sensors,
      freq,
      power,
    }
    const row = [latest.t, latest.cpu.busy, latest.mem.used, latest.net.rx, latest.net.tx, latest.disk.rd, latest.disk.wr, sensors.cpu]
    Object.keys(ring).forEach((k, i) => {
      ring[k].push(row[i])
      if (ring[k].length > KEEP) ring[k].shift()
    })
  }
  prev = raw
}

let ready = null
export function startSampler() {
  if (ready) return ready
  let warned = false
  const tick = () => sample().catch((err) => {
    if (!warned) console.error('sampler:', err.message)
    warned = true
  })
  ready = tick().then(() => sleep(500)).then(tick)
  ready.then(() => setInterval(tick, STEP).unref())
  return ready
}

function historySince(since) {
  let i = 0
  if (since) while (i < ring.t.length && ring.t[i] <= since) i++
  const out = {}
  for (const k of Object.keys(ring)) out[k] = ring[k].slice(i)
  return out
}

// ---------- host facts ----------
let host = null
async function hostInfo() {
  if (host) return host
  const osr = await tryRead('/etc/os-release')
  const dmi = async (k) => {
    const v = ((await tryRead(`/sys/class/dmi/id/${k}`)) || '').trim()
    return /^(to be filled|default string|system product name|system manufacturer|not specified|none|o\.e\.m\.?)$/i.test(v) ? '' : v
  }
  const khz = async (f) => Number(await tryRead(`/sys/devices/system/cpu/cpu0/cpufreq/${f}`)) || null
  const disks = []
  for (const d of (await hardware()).disks) {
    const b = `/sys/block/${d}`
    const sectors = Number(await tryRead(`${b}/size`)) || 0
    if (!sectors) continue // empty card readers and the like
    const tr = (await fs.readlink(b).catch(() => '')) || ''
    disks.push({
      name: d,
      model: ((await tryRead(`${b}/device/model`)) || '').trim(),
      size: sectors * 512,
      ssd: ((await tryRead(`${b}/queue/rotational`)) || '').trim() === '0',
      bus: /\/nvme/.test(tr) ? 'NVMe' : /\/usb/.test(tr) ? 'USB' : /\/ata\d/.test(tr) ? 'SATA' : /mmc/.test(d) ? 'MMC' : '',
    })
  }
  host = {
    name: os.hostname(),
    os: /^PRETTY_NAME="?([^"\n]*)"?/m.exec(osr || '')?.[1] || os.type(),
    kernel: os.release(),
    arch: os.arch(),
    cpu: (os.cpus()[0]?.model || '').replace(/\s+/g, ' ').trim(),
    cores: CORES,
    threadsPerCore: Number(((await tryRead('/sys/devices/system/cpu/cpu0/topology/thread_siblings_list')) || '0')
      .split(',').reduce((n, r) => { const [a, b] = r.split('-').map(Number); return n + (Number.isFinite(b) ? b - a + 1 : 1) }, 0)) || 1,
    freqMax: (await khz('cpuinfo_max_freq')) ? Math.round((await khz('cpuinfo_max_freq')) / 1000) : null,
    freqMin: (await khz('cpuinfo_min_freq')) ? Math.round((await khz('cpuinfo_min_freq')) / 1000) : null,
    governor: ((await tryRead('/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor')) || '').trim(),
    vendor: await dmi('sys_vendor'),
    product: await dmi('product_name'),
    board: [await dmi('board_vendor'), await dmi('board_name')].filter(Boolean).join(' '),
    bios: [await dmi('bios_vendor'), await dmi('bios_version'), await dmi('bios_date')].filter(Boolean).join(' '),
    disks,
  }
  return host
}

const FS_TYPES = new Set(['ext4', 'ext3', 'ext2', 'xfs', 'btrfs', 'vfat', 'exfat', 'f2fs', 'zfs'])

async function filesystems() {
  const seen = new Set()
  const out = []
  for (const line of (await fs.readFile('/proc/mounts', 'utf8')).split('\n')) {
    const [dev, mnt, type] = line.split(' ')
    // A device mounted twice (bind mounts) is counted once, at its first mount point.
    if (!dev?.startsWith('/dev/') || dev.startsWith('/dev/loop') || !FS_TYPES.has(type) || seen.has(dev)) continue
    seen.add(dev)
    const mount = mnt.replace(/\\040/g, ' ')
    try {
      const s = await fs.statfs(mount)
      out.push({ mount, dev, type, size: s.blocks * s.bsize, used: (s.blocks - s.bfree) * s.bsize, avail: s.bavail * s.bsize })
    } catch { /* not readable by ubuntu */ }
  }
  return out
}

// Addresses of the real network cards and how many TCP connections are open.
async function netInfo() {
  const { nics } = await hardware()
  const ifs = os.networkInterfaces()
  const addrs = nics.flatMap((n) => (ifs[n] || []).filter((a) => !a.internal && !a.address.startsWith('fe80')).map((a) => ({ nic: n, address: a.address, family: a.family })))
  let established = 0
  const ports = new Set() // one port listening on IPv4 and IPv6 is still one port
  for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) {
    for (const line of ((await tryRead(f)) || '').split('\n').slice(1)) {
      const [, local, , st] = line.trim().split(/\s+/)
      if (st === '01') established++
      else if (st === '0A') ports.add(local.slice(local.lastIndexOf(':') + 1))
    }
  }
  return { nics, addrs, tcp: { established, listen: ports.size } }
}

// ---------- systemd ----------
const UNIT_NAME = /^[\w@:\\][\w@.:\\-]*\.(service|scope)$/

const units = shared(async () => {
  try {
    const list = JSON.parse(await run('systemctl', ['list-units', '--type=service', '--all', '--output=json', '--no-pager']))
    return { map: new Map(list.map((u) => [u.unit, u])), failed: list.filter((u) => u.active === 'failed').map((u) => ({ unit: u.unit, description: u.description })) }
  } catch (err) {
    console.warn('systemctl list-units:', err.message)
    return { map: new Map(), failed: [] }
  }
}, 30_000)

async function unitInfo(unit) {
  if (!UNIT_NAME.test(unit)) return null
  try {
    const out = await run('systemctl', ['show', unit, '--timestamp=unix', '--no-pager',
      '-p', 'Description,ActiveState,SubState,ActiveEnterTimestamp,User,FragmentPath,WorkingDirectory,NRestarts,MemoryMax'])
    const p = Object.fromEntries(out.split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
    const since = /^@(\d+)/.exec(p.ActiveEnterTimestamp || '')?.[1]
    return {
      description: p.Description || '', active: p.ActiveState, sub: p.SubState,
      since: since ? Number(since) * 1000 : null, user: p.User || 'root',
      file: p.FragmentPath || null, dir: p.WorkingDirectory || null,
      restarts: Number(p.NRestarts) || 0,
      memoryMax: /^\d+$/.test(p.MemoryMax || '') ? Number(p.MemoryMax) : null,
    }
  } catch {
    return null
  }
}

// The kernel cuts a process name at 15 characters, and some programs install as
// a version number (claude runs as "2.1.327"): the command line says it better.
function displayName(comm, cmd) {
  const arg0 = (cmd || '').split(' ')[0]
  const base = arg0.slice(arg0.lastIndexOf('/') + 1).replace(/:$/, '')
  if (!base) return comm
  if (/^[\d.]+$/.test(comm)) return base
  if (comm.length >= 15 && base.startsWith(comm)) return base
  return comm
}

// ---------- services, containers and sessions (cgroups) ----------
const UNIT_DIR = /\.(service|scope)$/

async function cgroupLeaves() {
  const found = []
  async function visit(rel, depth) {
    let entries
    try {
      entries = await fs.readdir(path.join(CG, rel), { withFileTypes: true })
    } catch {
      return
    }
    const kids = entries.filter((e) => e.isDirectory() && (UNIT_DIR.test(e.name) || e.name.endsWith('.slice')))
    if (rel && UNIT_DIR.test(path.posix.basename(rel)) && !kids.length) {
      found.push(rel)
      return
    }
    if (depth < 6) for (const k of kids) await visit(rel ? `${rel}/${k.name}` : k.name, depth + 1)
  }
  await visit('', 0)
  return found
}

async function readGroup(rel) {
  const dir = path.join(CG, rel)
  // cgroup.procs lists processes; pids.current would count their threads too.
  const [cur, stat, cpu, procs, io] = await Promise.all(['memory.current', 'memory.stat', 'cpu.stat', 'cgroup.procs', 'io.stat'].map((f) => tryRead(`${dir}/${f}`)))
  let rd = 0
  let wr = 0
  for (const m of (io || '').matchAll(/rbytes=(\d+) wbytes=(\d+)/g)) {
    rd += Number(m[1])
    wr += Number(m[2])
  }
  // Like docker stats: page cache that can be dropped at once is not "used".
  const inactive = Number(/^inactive_file (\d+)/m.exec(stat || '')?.[1] || 0)
  return {
    mem: cur === null ? null : Math.max(0, Number(cur) - inactive),
    usage: Number(/^usage_usec (\d+)/m.exec(cpu || '')?.[1] || 0),
    pids: procs === null ? null : procs.split('\n').filter(Boolean).length,
    rd, wr,
  }
}

async function readGroups() {
  const leaves = await cgroupLeaves()
  const raws = await mapLimit(leaves, 16, readGroup)
  return { at: Date.now(), map: new Map(leaves.map((rel, i) => [rel, raws[i]])) }
}

// The heaviest process names a session or a tmux window better than its scope id,
// and its working directory tells two "claude" windows apart.
async function leadProcess(rel) {
  const procs = (await tryRead(path.join(CG, rel, 'cgroup.procs')) || '').split('\n').filter(Boolean).slice(0, 64)
  let best = null
  for (const pid of procs) {
    const [statm, comm] = await Promise.all([tryRead(`/proc/${pid}/statm`), tryRead(`/proc/${pid}/comm`)])
    const rss = Number(statm?.split(' ')[1] || 0)
    if (comm && (!best || rss > best.rss)) best = { rss, pid, comm: comm.trim() }
  }
  if (!best) return null
  const [cmd, cwd] = await Promise.all([
    fs.readFile(`/proc/${best.pid}/cmdline`).then((b) => b.toString('utf8').replace(/\0/g, ' ')).catch(() => ''),
    fs.readlink(`/proc/${best.pid}/cwd`).catch(() => null),
  ])
  return { name: displayName(best.comm, cmd), cwd }
}

function containerFacts(c) {
  return { id: c.id, image: c.image, state: c.state, health: c.health, exitCode: c.exitCode, project: c.project, dir: c.dir, ports: c.ports, gate: isLoginGate(c) }
}

async function describe(rel, containers, unitMap) {
  const base = path.posix.basename(rel)
  let m
  if ((m = /^docker-([0-9a-f]{64})\.scope$/.exec(base))) {
    const c = containers?.find((x) => x.id === m[1])
    return { kind: 'container', name: c?.name || m[1].slice(0, 12), container: c ? containerFacts(c) : { id: m[1] } }
  }
  if (rel === 'init.scope') return { kind: 'init', name: 'systemd', where: 'init' }
  if ((m = /^session-(\w+)\.scope$/.exec(base))) {
    const lead = await leadProcess(rel)
    return { kind: 'session', name: lead?.name || 'sessione', where: `sessione ${m[1]}`, dir: lead?.cwd || null }
  }
  if (base.startsWith('tmux-spawn-')) {
    const lead = await leadProcess(rel)
    return { kind: 'session', name: lead?.name || 'tmux', where: 'tmux', dir: lead?.cwd || null }
  }
  if (/^user@\d+\.service\/init\.scope$/.test(rel.split('/').slice(-2).join('/'))) return { kind: 'user', name: 'systemd --user', where: 'utente' }
  const user = rel.startsWith('user.slice/')
  if (base.endsWith('.service')) {
    const u = user ? null : unitMap.get(base)
    return { kind: user ? 'user' : 'service', name: base.replace(/\.service$/, ''), unit: base, desc: u?.description || null, where: user ? 'utente' : null }
  }
  const lead = await leadProcess(rel)
  return { kind: 'scope', name: lead?.name || base.replace(/\.scope$/, ''), unit: base, where: base.replace(/\.scope$/, ''), dir: lead?.cwd || null }
}

let gPrev = null

export const groups = shared(async () => {
  if (!gPrev || Date.now() - gPrev.at > 15_000) {
    gPrev = await readGroups()
    await sleep(400)
  }
  const [cur, containers, u] = await Promise.all([readGroups(), listContainers().catch(() => null), units()])
  const dt = Math.max(0.001, (cur.at - gPrev.at) / 1000)
  const list = []
  for (const [rel, g] of cur.map) {
    if (g.pids === 0) continue
    const p = gPrev.map.get(rel)
    list.push({
      id: rel,
      ...(await describe(rel, containers, u.map)),
      mem: g.mem,
      cpu: p ? round1(Math.max(0, (g.usage - p.usage) / 1e6 / dt / CORES * 100)) : 0,
      pids: g.pids,
      rd: p ? Math.round(Math.max(0, (g.rd - p.rd) / dt)) : 0,
      wr: p ? Math.round(Math.max(0, (g.wr - p.wr) / dt)) : 0,
    })
  }
  gPrev = cur
  // Containers that are not running have no cgroup, and failed units lost theirs:
  // both still belong in the list, the first to be started again, the second to be seen.
  const running = new Set(list.filter((g) => g.kind === 'container').map((g) => g.container.id))
  for (const c of containers || []) {
    if (running.has(c.id)) continue
    list.push({ id: `container:${c.id}`, kind: 'container', name: c.name, container: containerFacts(c), mem: null, cpu: null, pids: 0, rd: 0, wr: 0 })
  }
  for (const f of u.failed) {
    if (list.some((g) => g.unit === f.unit)) continue
    list.push({ id: `unit:${f.unit}`, kind: 'service', name: f.unit.replace(/\.service$/, ''), unit: f.unit, desc: f.description, failed: true, mem: null, cpu: null, pids: 0, rd: 0, wr: 0 })
  }
  for (const g of list) if (g.unit && u.map.get(g.unit)?.active === 'failed') g.failed = true
  return { list, docker: containers ? null : 'Docker non risponde: i container compaiono con il loro id.' }
}, 1500)

// ---------- processes ----------
const pinfo = new Map() // pid -> facts that do not change while the process lives
let pPrev = null

async function readProcs() {
  const names = (await fs.readdir('/proc')).filter((n) => /^\d+$/.test(n))
  const at = Date.now()
  const rows = await mapLimit(names, 48, async (n) => {
    const stat = await tryRead(`/proc/${n}/stat`)
    if (!stat) return null
    const close = stat.lastIndexOf(')')
    const comm = stat.slice(stat.indexOf('(') + 1, close)
    const f = stat.slice(close + 2).split(' ')
    const pid = Number(n)
    const ppid = Number(f[1])
    const start = Number(f[19])
    const kernel = pid === 2 || ppid === 2
    let info = pinfo.get(pid)
    // exec() keeps the pid and the start time but changes the program: comm tells.
    if (!info || info.start !== start || info.comm !== comm) {
      const [st, cg, cmd] = kernel ? [] : await Promise.all([
        fs.stat(`/proc/${n}`).catch(() => null), tryRead(`/proc/${n}/cgroup`), fs.readFile(`/proc/${n}/cmdline`).catch(() => null),
      ])
      info = {
        start, comm,
        uid: kernel ? 0 : st?.uid ?? -1,
        cg: kernel ? '' : /^0::\/(.*)$/m.exec(cg || '')?.[1] || '',
        cmd: cmd ? cmd.toString('utf8').replace(/\0+$/, '').replace(/\0/g, ' ').slice(0, 240) : '',
      }
      pinfo.set(pid, info)
    }
    return { pid, ppid, name: comm, state: f[0], ticks: Number(f[11]) + Number(f[12]), threads: Number(f[17]), start, rss: Number(f[21]) * PAGE, kernel, info }
  })
  const live = rows.filter(Boolean)
  const alive = new Set(live.map((r) => r.pid))
  for (const pid of pinfo.keys()) if (!alive.has(pid)) pinfo.delete(pid)
  return { at, rows: live }
}

export const procs = shared(async () => {
  if (!pPrev || Date.now() - pPrev.at > 15_000) {
    pPrev = await readProcs()
    await sleep(400)
  }
  const cur = await readProcs()
  const ids = await idNames()
  const dt = Math.max(0.001, (cur.at - pPrev.at) / 1000)
  const before = new Map(pPrev.rows.map((r) => [r.pid, r]))
  pPrev = cur
  const list = []
  let kernel = 0
  for (const r of cur.rows) {
    if (r.kernel) {
      kernel++
      continue
    }
    const p = before.get(r.pid)
    const ticks = p && p.start === r.start ? r.ticks - p.ticks : 0
    list.push({
      pid: r.pid, ppid: r.ppid, name: displayName(r.name, r.info.cmd), user: ids.user(r.info.uid), mine: r.info.uid === process.getuid(),
      cpu: round1(Math.max(0, ticks / HZ / dt / CORES * 100)), mem: r.rss, threads: r.threads, state: r.state,
      start: Math.round(btime + (r.start / HZ) * 1000), g: r.info.cg, cmd: r.info.cmd.slice(0, 160),
    })
  }
  return { list, kernel, self: process.pid }
}, 1500)

// ---------- snapshot, history, details ----------
function alerts(now, fsList, failed, containers) {
  const out = []
  if (!now) return out
  const cpuMinute = ring.cpu.slice(-30)
  const avg = cpuMinute.reduce((a, b) => a + b, 0) / Math.max(1, cpuMinute.length)
  if (cpuMinute.length >= 15 && avg >= 90) out.push({ id: 'cpu', pct: round1(avg) })
  if (now.mem.total && now.mem.available / now.mem.total < 0.1) out.push({ id: 'mem', available: now.mem.available, total: now.mem.total })
  for (const f of fsList) if (f.size && f.used / f.size >= 0.9) out.push({ id: 'disk', mount: f.mount, used: f.used, size: f.size, avail: f.avail })
  if (failed.length) out.push({ id: 'failed', units: failed.map((f) => f.unit) })
  const sick = (containers || []).filter((c) => c.health === 'unhealthy' || c.state === 'restarting' || c.state === 'dead')
  if (sick.length) out.push({ id: 'containers', list: sick.map((c) => ({ name: c.name, state: c.state, health: c.health })) })
  return out
}

export async function snapshot({ since, history, withGroups, withProcs }) {
  await startSampler()
  const [h, fsList, u, containers, net] = await Promise.all([hostInfo(), filesystems(), units(), listContainers().catch(() => null), netInfo()])
  const out = { host: h, now: latest, boot: btime, step: STEP, fs: fsList, net, alerts: alerts(latest, fsList, u.failed, containers) }
  if (history || since) out.history = historySince(since)
  if (withGroups) Object.assign(out, { groups: await groups() })
  if (withProcs) Object.assign(out, { procs: await procs() })
  return out
}

const GROUP_ID = /^(container:[0-9a-f]{64}|unit:[\w@.:\\-]+|[\w@.:\\/-]+)$/

export async function groupDetails(id) {
  if (typeof id !== 'string' || !GROUP_ID.test(id) || id.includes('..')) throw new HttpError(400, 'bad_group', 'Gruppo non valido.')
  const [{ list }, p] = await Promise.all([groups(), procs()])
  const g = list.find((x) => x.id === id)
  if (!g) throw new HttpError(404, 'group_gone', 'Non è più in esecuzione.')
  const out = { ...g, procs: p.list.filter((x) => x.g === id).sort((a, b) => b.mem - a.mem).slice(0, 60) }
  if (g.unit && g.kind === 'service') out.unitInfo = await unitInfo(g.unit)
  if (g.kind === 'container' && g.container?.image) out.inspect = await inspectContainer(g.container.id).catch(() => null)
  return out
}

export async function procDetails(pid, start) {
  if (!Number.isInteger(pid) || pid < 1) throw new HttpError(400, 'bad_pid', 'Processo non valido.')
  const stat = await tryRead(`/proc/${pid}/stat`)
  if (!stat) throw new HttpError(404, 'gone', 'Il processo non c\'è più.')
  const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  if (start !== undefined && Math.round(btime + (Number(f[19]) / HZ) * 1000) !== start) {
    throw new HttpError(404, 'gone', 'Il processo non c\'è più: quel numero ora è di un altro programma.')
  }
  const [cmd, cwd, exe, status, fds, st] = await Promise.all([
    fs.readFile(`/proc/${pid}/cmdline`).then((b) => b.toString('utf8').replace(/\0+$/, '').replace(/\0/g, ' ').slice(0, 4000)).catch(() => ''),
    fs.readlink(`/proc/${pid}/cwd`).catch(() => null),
    fs.readlink(`/proc/${pid}/exe`).catch(() => null),
    tryRead(`/proc/${pid}/status`),
    fs.readdir(`/proc/${pid}/fd`).then((l) => l.length).catch(() => null),
    fs.stat(`/proc/${pid}`).catch(() => null),
  ])
  const field = (k) => new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(status || '')?.[1]?.trim()
  return {
    pid, cmd, cwd, exe, fds,
    swap: Number.parseInt(field('VmSwap') || '0', 10) * 1024,
    nice: Number(f[16]),
    mine: st?.uid === process.getuid(),
    self: pid === process.pid,
  }
}

export async function signalProcess(pid, start, signal) {
  if (!Number.isInteger(pid) || pid <= 1) throw new HttpError(400, 'bad_pid', 'Processo non valido.')
  if (!['TERM', 'KILL'].includes(signal)) throw new HttpError(400, 'bad_signal', 'Segnale non valido.')
  if (pid === process.pid) throw new HttpError(409, 'self', 'È Filebox stesso: riavvialo da SSH con sudo systemctl restart filebox.')
  const stat = await tryRead(`/proc/${pid}/stat`)
  if (!stat) throw new HttpError(404, 'gone', 'Il processo era già terminato.')
  const comm = stat.slice(stat.indexOf('(') + 1, stat.lastIndexOf(')'))
  const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  if (Math.round(btime + (Number(f[19]) / HZ) * 1000) !== start) {
    throw new HttpError(409, 'pid_reused', 'Quel numero ora appartiene a un altro programma: niente da terminare.')
  }
  const st = await fs.stat(`/proc/${pid}`).catch(() => null)
  if (st && st.uid !== process.getuid()) {
    const ids = await idNames()
    throw new HttpError(403, 'not_owner', `Appartiene a ${ids.user(st.uid)}: Filebox gira come ubuntu e termina solo i processi di ubuntu.`)
  }
  try {
    process.kill(pid, `SIG${signal}`)
  } catch (err) {
    if (err.code === 'ESRCH') throw new HttpError(404, 'gone', 'Il processo era già terminato.')
    if (err.code === 'EPERM') throw new HttpError(403, 'not_owner', 'Permesso negato: il processo non è di ubuntu.')
    throw err
  }
  return { ok: true, pid, name: comm }
}
