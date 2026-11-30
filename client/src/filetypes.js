export const extOf = (name) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg', 'heic', 'tif', 'tiff'])
const VIDEO = new Set(['mp4', 'm4v', 'webm', 'mov', 'ogv', 'mkv', 'avi'])
const AUDIO = new Set(['mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav', 'flac', 'weba'])
const ARCHIVE = new Set(['zip', 'gz', 'tgz', 'xz', 'bz2', 'zst', '7z', 'rar', 'tar', 'deb', 'jar', 'apk', 'iso', 'whl'])
const TEXT = new Set(['txt', 'md', 'markdown', 'rst', 'csv', 'tsv', 'text'])
const CODE = new Set([
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cc', 'cs', 'php',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'lua', 'pl', 'swift', 'sql', 'html', 'htm', 'ejs', 'vue', 'svelte', 'css', 'scss',
  'sass', 'less', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'xml', 'ini', 'conf', 'cfg', 'env', 'service', 'timer', 'socket',
  'mount', 'properties', 'webmanifest', 'gradle', 'mk', 'diff', 'patch', 'nginx', 'plist',
])
const NAMED = new Set(['dockerfile', 'makefile', 'caddyfile', 'crontab', 'readme', 'license', 'procfile', 'gemfile', 'jenkinsfile'])

export function kind(entry) {
  if (entry.type === 'dir') return 'dir'
  if (entry.type === 'broken') return 'broken'
  if (entry.type === 'other') return 'other'
  const n = entry.name.toLowerCase()
  if (/\.(log|out|err)(\.\d+)?$/.test(n)) return 'log'
  const ext = extOf(n)
  if (IMAGE.has(ext)) return 'image'
  if (VIDEO.has(ext)) return 'video'
  if (AUDIO.has(ext)) return 'audio'
  if (ext === 'pdf') return 'pdf'
  if (ARCHIVE.has(ext)) return 'archive'
  if (CODE.has(ext) || NAMED.has(n) || (n.startsWith('.') && !ext)) return 'code'
  if (TEXT.has(ext)) return 'text'
  return 'file'
}

export const ICON = {
  dir: 'folder', code: 'code', text: 'text', log: 'log', image: 'image', video: 'video', audio: 'audio',
  archive: 'archive', pdf: 'pdf', file: 'file', broken: 'link', other: 'file',
}

const LANG_BY_EXT = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', cts: 'typescript',
  json: 'json', jsonc: 'json', webmanifest: 'json',
  py: 'python', pyw: 'python',
  html: 'html', htm: 'html', ejs: 'html', vue: 'html', svelte: 'html',
  css: 'css', scss: 'css', less: 'css',
  md: 'markdown', markdown: 'markdown',
  yml: 'yaml', yaml: 'yaml',
  sql: 'sql',
  xml: 'xml', svg: 'xml', plist: 'xml',
  php: 'php',
  rs: 'rust',
  c: 'cpp', h: 'cpp', cpp: 'cpp', hpp: 'cpp', cc: 'cpp', cxx: 'cpp',
  java: 'java',
  go: 'go',
  toml: 'toml',
  diff: 'diff', patch: 'diff',
  sh: 'shell', bash: 'shell', zsh: 'shell', ksh: 'shell',
  ini: 'properties', conf: 'properties', cfg: 'properties', properties: 'properties', env: 'properties',
  service: 'properties', timer: 'properties', socket: 'properties', mount: 'properties', desktop: 'properties',
}
const SHELL_NAMES = new Set(['.bashrc', '.profile', '.bash_profile', '.zshrc', '.bash_aliases', '.bash_logout', 'crontab'])
const PROP_NAMES = new Set(['.npmrc', '.editorconfig', '.gitconfig', '.gitmodules'])

export function langOf(path) {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  if (name === 'dockerfile' || name.endsWith('.dockerfile')) return 'dockerfile'
  if (name.startsWith('.env') || PROP_NAMES.has(name)) return 'properties'
  if (SHELL_NAMES.has(name)) return 'shell'
  if (path.includes('/nginx/') || extOf(name) === 'nginx') return 'nginx'
  return LANG_BY_EXT[extOf(name)] || null
}

export const LANG_LABEL = {
  javascript: 'JavaScript', typescript: 'TypeScript', json: 'JSON', python: 'Python', html: 'HTML', css: 'CSS',
  markdown: 'Markdown', yaml: 'YAML', sql: 'SQL', xml: 'XML', php: 'PHP', rust: 'Rust', cpp: 'C/C++', java: 'Java',
  go: 'Go', toml: 'TOML', diff: 'Diff', shell: 'Shell', properties: 'Config', dockerfile: 'Dockerfile', nginx: 'nginx',
}
