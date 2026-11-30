import { h, icon } from './dom.js'

// Metro line colour for a path's root, so a folder always rides the same line.
export function lineOf(path) {
  if (path === '/home' || path.startsWith('/home/') || path.startsWith('/root')) return 'm2'
  if (path.startsWith('/etc')) return 'm4'
  if (path.startsWith('/var')) return 'm3'
  if (/^\/(usr|opt|srv|snap)(\/|$)/.test(path)) return 'm5'
  return 'm1'
}

// One header DOM for every skin: grid areas in CSS decide where the title, the
// back button and the path go (band + path, line + band, or large title).
export function header({ kind, title, path, back, actions = [], onCrumb, currentLast = true }) {
  const backBtn = h('button.ib.hdr-back', {
    type: 'button', hidden: !back, 'aria-label': back?.aria || 'Indietro', title: back?.aria,
    on: { click: () => back?.onClick() },
  }, icon('back'), h('span.hdr-back-label', null, back?.label || ''))
  const el = h('header.hdr', { dataset: { kind, crumbs: path ? 'yes' : 'none' } },
    backBtn,
    h('h1.hdr-title', null, h('span.ell', { title }, title)),
    h('div.hdr-actions', null, actions))
  if (path) el.append(crumbs(path, onCrumb, currentLast))
  return el
}

function crumbs(path, onCrumb, currentLast) {
  const segs = [{ name: '/', path: '/' }]
  let acc = ''
  for (const part of path.split('/').filter(Boolean)) {
    acc += '/' + part
    segs.push({ name: part, path: acc })
  }
  const nav = h('nav.crumbs', { 'aria-label': 'Percorso', dataset: { line: lineOf(path) } },
    h('ol', null, segs.map((s, i) => h('li', null, h('button.crumb', {
      type: 'button', title: s.path,
      'aria-current': currentLast && i === segs.length - 1 ? 'page' : null,
      on: { click: () => onCrumb?.(s.path) },
    }, h('span', null, s.name))))))
  requestAnimationFrame(() => {
    nav.scrollLeft = nav.scrollWidth
    nav.classList.toggle('clipped', nav.scrollWidth > nav.clientWidth + 1)
  })
  nav.addEventListener('scroll', () => nav.classList.toggle('clipped', nav.scrollLeft > 2), { passive: true })
  return nav
}

export function iconButton(name, label, onClick, extra = {}) {
  return h('button.ib', { type: 'button', 'aria-label': label, title: label, on: { click: onClick }, ...extra }, icon(name))
}
