// Tiny vanilla sub-app (protocol 1) served by dev/mock.ts at /apps/demo/<version>/index.js.
const version = new URL(import.meta.url).pathname.split('/')[3]
const pages = [
  { path: 'dashboard', title: 'Dashboard', menu: true, icon: 'home' },
  { path: 'orders', title: 'Orders', perm: 'order:view', menu: true, icon: 'list' },
  { path: 'refunds', title: 'Refunds', perm: 'refund:approve', menu: true, icon: 'file' },
  { path: 'secret', title: 'Secret', perm: 'secret:view' },
]
let render
let off

export default {
  protocol: 1,
  code: 'demo',
  name: 'Demo',
  pages,
  mount(el, ctx) {
    render = () => {
      const page = location.pathname.slice(ctx.basePath.length + 1) || '(root)'
      el.innerHTML = `<div class="demo-app"><h2>Demo ${version} — ${page}</h2>
        <p>Hello ${ctx.user.name}${ctx.user.isSuper ? ' (super)' : ''}. can(order:view)=${ctx.can('order:view')}, can(refund:approve)=${ctx.can('refund:approve')}</p>
        <p><a href="#" data-nav="/demo/orders">orders</a> · <a href="#" data-nav="/demo/orders/42">orders/42</a> ·
        <a href="#" data-nav="/demo/secret">secret</a> · <a href="#" data-nav="/_account">account</a></p>
        <button data-call>Call demo API</button> <output></output></div>`
    }
    el.onclick = async (e) => {
      const nav = e.target.closest('[data-nav]')
      if (nav) {
        e.preventDefault()
        ctx.navigate(nav.dataset.nav)
      }
      if (e.target.matches('[data-call]')) {
        const r = await ctx.request('/hello')
        el.querySelector('output').textContent = `${r.status} ${await r.text()}`
      }
    }
    addEventListener('popstate', render)
    off = ctx.on('profile', render)
    render()
  },
  unmount(el) {
    removeEventListener('popstate', render)
    off?.()
    el.innerHTML = ''
  },
}
