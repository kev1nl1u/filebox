// One stroke family, 24px grid, 1.75 stroke (set in CSS). Drawn for this app.
const FILE = 'M6.5 3h7.5l4 4v13.5a.5.5 0 0 1-.5.5h-11a.5.5 0 0 1-.5-.5v-17A.5.5 0 0 1 6.5 3zM14 3v4h4'
const FOLDER = 'M3 7.5A1.5 1.5 0 0 1 4.5 6h4.2l2 2.2h8.8A1.5 1.5 0 0 1 21 9.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z'
const TRAY = 'M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5'

const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  more: '<circle cx="12" cy="5" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.4" fill="currentColor" stroke="none"/>',
  folder: `<path d="${FOLDER}"/>`,
  file: `<path d="${FILE}"/>`,
  code: `<path d="${FILE}"/><path d="M10.5 12l-2 2 2 2M13.5 12l2 2-2 2"/>`,
  text: `<path d="${FILE}"/><path d="M9 11.5h6M9 14.5h6M9 17.5h3.5"/>`,
  log: `<path d="${FILE}"/><path d="M8.5 11h7M8.5 13.5h7M8.5 16h7M8.5 18.5h4"/>`,
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><circle cx="9" cy="10" r="1.6"/><path d="M20.5 15.5l-4.5-4.5-8.5 8.5"/>',
  video: '<rect x="3" y="5.5" width="13" height="13" rx="1.5"/><path d="M16 10l5-3v10l-5-3"/>',
  audio: '<path d="M9 18V6.5l10-2.2v11.5"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="15.8" r="2.5"/>',
  archive: '<rect x="4" y="3.5" width="16" height="17" rx="1.5"/><path d="M12 3.5v2.5M12 8v2M10.5 12.5h3v3.5h-3z"/>',
  pdf: `<path d="${FILE}"/><path d="M8.5 13.5h7v4.5h-7z"/>`,
  link: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
  lock: '<rect x="5" y="11" width="14" height="9.5" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.2-4.2"/>',
  sort: '<path d="M7 4v16M3.5 16.5L7 20l3.5-3.5M13 6h8M13 11h6M13 16h4"/>',
  upload: `<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="${TRAY}"/>`,
  download: `<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="${TRAY}"/>`,
  plus: '<path d="M12 5v14M5 12h14"/>',
  select: '<rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  undo: '<path d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  goto: '<path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16"/>',
  wrap: '<path d="M4 6h16M4 12h13a3 3 0 0 1 0 6h-4M15 16l-2 2 2 2M4 18h5"/>',
  trash: '<path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13M10 11v5.5M14 11v5.5"/>',
  restore: '<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4.5V9h4.5"/>',
  move: '<path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h3.7l2 2.2h8.3A1.5 1.5 0 0 1 21 9.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 4 18.5z"/><path d="M9.5 14h6.5M13.5 11.5L16 14l-2.5 2.5"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="1.5"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>',
  rename: '<path d="M4 20h4L18.5 9.5a2.12 2.12 0 0 0-3-3L5 17v3zM13.5 8.5l3 3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.4"/>',
  star: '<path d="M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.7l-5.1 2.7 1-5.6-4.1-4 5.7-.8z"/>',
  starred: '<path d="M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.7l-5.1 2.7 1-5.6-4.1-4 5.7-.8z" fill="currentColor"/>',
  home: '<path d="M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  places: '<path d="M7 4h10v16l-5-3.8L7 20z"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  follow: '<path d="M12 4v11M7 10.5l5 5 5-5M5 20h14"/>',
  up: '<path d="M12 20V9M7 13.5l5-5 5 5M5 4h14"/>',
  alert: '<path d="M12 4.5l8.5 15h-17z"/><path d="M12 10.5v4M12 17v.4"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  newdir: `<path d="${FOLDER}"/><path d="M12 10.8v6M9 13.8h6"/>`,
  newfile: `<path d="${FILE}"/><path d="M12 11v6M9 14h6"/>`,
  disk: '<path d="M4 6.5C4 5 7.6 4 12 4s8 1 8 2.5v11C20 19 16.4 20 12 20s-8-1-8-2.5z"/><path d="M4 6.5C4 8 7.6 9 12 9s8-1 8-2.5M4 12c0 1.5 3.6 2.5 8 2.5s8-1 8-2.5"/>',
  logout: '<path d="M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l4-4-4-4M14 12H4"/>',
  tick: '<path d="M3.5 12.8c2.2 1.1 3.6 2.9 4.6 5C10.6 11.6 14.4 7 20.5 3.8"/>',
  server: '<rect x="4" y="4" width="16" height="7" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/><path d="M8 7.5h.5M8 16.5h.5"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  merge: '<circle cx="6" cy="5.5" r="2"/><circle cx="6" cy="18.5" r="2"/><circle cx="18" cy="12" r="2"/><path d="M6 7.5v9M8 5.5c5 0 8 2 8 4.5"/>',
  pulse: '<path d="M3 12.5h3.6l2.6-6.8 5 13.3 2.7-6.5H21"/>',
  cpu: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/><rect x="9.75" y="9.75" width="4.5" height="4.5" rx=".6"/><path d="M10 3.5v3M14 3.5v3M10 17.5v3M14 17.5v3M3.5 10h3M3.5 14h3M17.5 10h3M17.5 14h3"/>',
  ram: '<rect x="3" y="6.5" width="18" height="9.5" rx="1"/><path d="M7 9.5v3.5M10.3 9.5v3.5M13.7 9.5v3.5M17 9.5v3.5M5.5 16v2.5M9 16v2.5M15 16v2.5M18.5 16v2.5"/>',
  net: '<path d="M8.5 4v14.5M5 15l3.5 3.5L12 15M15.5 20V5.5M12 9l3.5-3.5L19 9"/>',
  box: '<path d="M12 3.2l7.8 4.3v9L12 20.8l-7.8-4.3v-9z"/><path d="M4.4 7.6L12 11.8l7.6-4.2M12 11.8v8.8"/>',
  cog: `<path d="${gear()}"/><circle cx="12" cy="12" r="2.8"/>`,
  term: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><path d="M7.5 9.5l3 2.5-3 2.5M12.5 14.5h4"/>',
  pause: '<rect x="7" y="5.5" width="3" height="13" rx=".8"/><rect x="14" y="5.5" width="3" height="13" rx=".8"/>',
  play: '<path d="M8 5.6v12.8a.6.6 0 0 0 .9.5l10-6.4a.6.6 0 0 0 0-1L8.9 5.1a.6.6 0 0 0-.9.5z"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/>',
}

// Eight flat teeth, drawn on the same 24px grid as the rest of the set.
function gear(teeth = 8, rIn = 6.6, rOut = 9.2) {
  const pts = []
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2
    const w = Math.PI / teeth
    for (const [r, da] of [[rIn, -w * 0.62], [rOut, -w * 0.36], [rOut, w * 0.36], [rIn, w * 0.62]]) {
      pts.push(`${(12 + r * Math.cos(a + da)).toFixed(2)} ${(12 + r * Math.sin(a + da)).toFixed(2)}`)
    }
  }
  return `M${pts.join('L')}z`
}

export function injectSprite() {
  const symbols = Object.entries(ICONS)
    .map(([name, body]) => `<symbol id="i-${name}" viewBox="0 0 24 24">${body}</symbol>`)
    .join('')
  const holder = document.createElement('div')
  holder.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true">${symbols}</svg>`
  document.body.prepend(holder.firstChild)
}
