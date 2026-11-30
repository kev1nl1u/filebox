import { h, icon } from './dom.js'

// Bottom sheet on phones, centred dialog on wider screens; built on <dialog>
// so focus trapping and Escape come from the platform.
// The app never scrolls the window, but mobile browsers do when the sheet's
// first button takes focus while it slides in: the whole page stays shifted.
const unshift = () => {
  if (scrollX || scrollY) scrollTo(0, 0)
}

export function openSheet({ title, subtitle, mono, body, footer, wide, onClose }) {
  const dlg = h(`dialog.sheet${wide ? '.wide' : ''}`, { 'aria-label': title || undefined })
  dlg.append(h('div.sheet-grip', { 'aria-hidden': 'true' }))
  if (title) {
    dlg.append(h('header.sheet-hd', null, h('h2', null, title), subtitle ? h(`p${mono ? '.mono' : ''}`, null, subtitle) : null))
  }
  if (body) dlg.append(body)
  if (footer) dlg.append(footer)
  const close = () => {
    if (dlg.open) dlg.close()
  }
  // A click that lands on the dialog element itself is a click on the backdrop.
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) close()
  })
  dlg.addEventListener('close', () => {
    dlg.remove()
    unshift()
    onClose?.()
  })
  document.body.append(dlg)
  dlg.showModal()
  unshift()
  requestAnimationFrame(unshift)
  dlg.addEventListener('animationend', unshift, { once: true })
  return { el: dlg, close }
}

export function menu({ title, subtitle, mono, items }) {
  return new Promise((resolve) => {
    let chosen = null
    const body = h('div.sheet-bd', { role: 'menu' })
    for (const it of items) {
      if (!it) continue
      if (it.sep) {
        body.append(h('div.mi-sep', { role: 'separator' }))
        continue
      }
      if (it.group) {
        body.append(h('div.mi-group', null, it.group))
        continue
      }
      body.append(h(`button.mi${it.danger ? '.danger' : ''}${it.on ? '.on' : ''}`, {
        type: 'button', role: 'menuitem', disabled: it.disabled,
        on: { click: () => { chosen = it; sheet.close() } },
      }, it.icon ? icon(it.icon) : null, h('span.mi-l', null, it.label), it.hint ? h('span.mi-h', null, it.hint) : null))
    }
    const sheet = openSheet({ title, subtitle, mono, body, onClose: () => {
      resolve(chosen)
      chosen?.action?.()
    } })
  })
}

export function prompt({ title, subtitle, label, value = '', confirm = 'OK', select, mono, validate, hint }) {
  return new Promise((resolve) => {
    let result = null
    const input = h(`input.field${mono ? '.mono' : ''}`, {
      id: 'sheet-input', value, autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
    })
    const err = h('p.err', { hidden: true, role: 'alert' })
    const form = h('form', { method: 'dialog', on: { submit: (e) => {
      e.preventDefault()
      const v = input.value.trim()
      const problem = validate?.(v)
      if (problem) {
        err.textContent = problem
        err.hidden = false
        input.focus()
        return
      }
      result = v
      sheet.close()
    } } },
    h('div.sheet-bd.pad', null, label ? h('label.lbl', { for: 'sheet-input' }, label) : null, input, hint ? h('p.hint', null, hint) : null, err),
    h('footer.sheet-ft', null,
      h('button.btn', { type: 'button', on: { click: () => sheet.close() } }, 'Annulla'),
      h('button.btn.primary', { type: 'submit' }, confirm)))
    const sheet = openSheet({ title, subtitle, mono: true, body: form, onClose: () => resolve(result) })
    requestAnimationFrame(() => {
      input.focus()
      if (select) input.setSelectionRange(select[0], select[1])
      else input.select()
    })
  })
}

export function confirm({ title, message, confirm: ok = 'Conferma', danger, cancel = 'Annulla' }) {
  return choose({ title, message, cancel, choices: [{ value: true, label: ok, kind: danger ? 'danger' : 'primary' }] })
    .then((r) => r?.value === true)
}

// choices: [{ value, label, kind: 'primary' | 'danger' | undefined }]; optional checkbox
export function choose({ title, message, choices, cancel = 'Annulla', checkbox }) {
  return new Promise((resolve) => {
    let result = null
    const box = checkbox ? h('input', { type: 'checkbox', id: 'sheet-check', class: 'switch' }) : null
    const body = h('div.sheet-bd.pad', null,
      message ? (typeof message === 'string' ? h('p', null, message) : message) : null,
      box ? h('label.check-row', { for: 'sheet-check' }, box, checkbox.label) : null)
    const footer = h('footer.sheet-ft', null,
      cancel ? h('button.btn', { type: 'button', on: { click: () => sheet.close() } }, cancel) : null,
      choices.map((c) => h(`button.btn${c.kind ? '.' + c.kind : ''}`, {
        type: 'button', on: { click: () => { result = { value: c.value, checked: box?.checked ?? false }; sheet.close() } },
      }, c.label)))
    const sheet = openSheet({ title, body, footer, onClose: () => resolve(result) })
    requestAnimationFrame(() => footer.lastChild.focus())
  })
}
