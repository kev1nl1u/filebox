import { h } from './dom.js'

let host

export function toast(message, { action, kind, timeout = 5000 } = {}) {
  host ??= document.body.appendChild(h('div.toasts', { role: 'status', 'aria-live': 'polite' }))
  const el = h(`div.toast${kind === 'error' ? '.error' : ''}`, null, h('span', null, message))
  let timer
  const close = () => {
    clearTimeout(timer)
    el.classList.add('out')
    setTimeout(() => el.remove(), 180)
  }
  if (action) {
    el.append(h('button', { type: 'button', on: { click: () => { close(); action.onClick() } } }, action.label))
  }
  host.append(el)
  while (host.children.length > 3) host.firstChild.remove()
  if (timeout) timer = setTimeout(close, kind === 'error' ? Math.max(timeout, 7000) : timeout)
  return { close, update: (text) => { el.firstChild.textContent = text } }
}

export const toastError = (err) => toast(err?.message || String(err), { kind: 'error' })
