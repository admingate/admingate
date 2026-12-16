// SAMPLE PAGE — replace it: an "Invoices" table over in-memory data (src/data.ts). Keep the defineApp /
// mount / unmount shape, render your own page, and update `pages` in admingate.config.ts.
import { defineApp } from 'admingate'
import config from '../admingate.config'
import './app.css'

const COLUMNS = ['Invoice', 'Customer', 'Amount', 'Status', 'Due']
const cleanups = new WeakMap<HTMLElement, () => void>()
const node = (tag: string, text: string) => Object.assign(document.createElement(tag), { textContent: text })

// The build entry (dist/index.js): its default export is what the portal mounts. No framework needed.
export default defineApp({
  ...config.app,
  async mount(el, ctx) {
    let stopped = false
    let off = () => {}
    cleanups.set(el, () => {
      stopped = true
      off()
    })
    const { invoices } = await import('./data') // a separate chunk, loaded on first mount
    if (stopped) return // unmounted while loading
    const rows = invoices.map((i) => [i.id, i.customer, i.amount, i.status, i.due])
    const render = () => {
      const table = document.createElement('table')
      table.createTHead().insertRow().append(...COLUMNS.map((c) => node('th', c)))
      const body = table.createTBody()
      for (const r of rows) body.insertRow().append(...r.map((v) => node('td', v)))
      const toolbar = node('p', `Signed in as ${ctx.user.name} `)
      if (ctx.can('invoice:export')) toolbar.append(Object.assign(node('button', 'Export CSV'), { onclick: () => exportCsv([COLUMNS, ...rows]) }))
      el.replaceChildren(node('h1', config.app.name), toolbar, table)
    }
    el.style.padding = '24px' // the portal leaves the content area to the app
    render()
    off = ctx.on('profile', render) // permissions changed: re-render
  },
  unmount(el) {
    cleanups.get(el)?.()
    cleanups.delete(el)
    el.replaceChildren()
  },
})

function exportCsv(rows: string[][]) {
  const csv = rows.map((r) => r.map((v) => `"${v.replaceAll('"', '""')}"`).join(',')).join('\n')
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'export.csv' })
  a.click()
  URL.revokeObjectURL(a.href)
}
