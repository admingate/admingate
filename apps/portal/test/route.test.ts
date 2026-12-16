import { expect, test } from 'bun:test'
import type { Profile } from 'admingate'
import { readdirSync, readFileSync } from 'node:fs'
import { ACCESS, adminSections, ADMIN_SECTIONS, appHues, byGroup, filterGroups, ICONS, matchPage, navGroups, resolveApp, splitPath } from '../src/route'

const profile = (permissions: string[], is_super = false): Profile => ({ id: 1, username: 'u', name: 'U', is_super, roles: [], permissions })
const app = {
  code: 'orders',
  pages: [
    { path: 'refunds', title: 'Refunds', perm: 'refund:approve', menu: true },
    { path: 'list', title: 'Orders', menu: true },
    { path: 'list/export', title: 'Export', perm: 'order:export' },
    { path: 'hidden', title: 'Hidden', perm: 'x:y' },
  ],
}

test('matchPage uses path prefixes on segment boundaries, longest first', () => {
  expect(matchPage(app.pages, 'list')?.title).toBe('Orders')
  expect(matchPage(app.pages, 'list/12')?.title).toBe('Orders')
  expect(matchPage(app.pages, 'list/export/csv')?.title).toBe('Export')
  expect(matchPage(app.pages, 'listing')).toBeUndefined()
})

test('app root redirects to the first visible menu page', () => {
  expect(resolveApp(app, '', profile(['orders/refund:approve']))).toEqual({ redirect: '/orders/refunds' })
  expect(resolveApp(app, '', profile([]))).toEqual({ redirect: '/orders/list' })
  expect(resolveApp({ code: 'x', pages: [] }, '', profile([]))).toEqual({})
})

test('pages the user lacks are denied; super admins and unknown pages pass', () => {
  expect(resolveApp(app, 'list/export', profile([]))).toEqual({ denied: true })
  expect(resolveApp(app, 'list/export', profile(['orders/order:export']))).toEqual({})
  expect(resolveApp(app, 'hidden', profile([], true))).toEqual({})
  expect(resolveApp(app, 'unknown/page', profile([]))).toEqual({})
})

test('admin sections follow admingate permissions', () => {
  expect(adminSections(profile(['admingate/roles:read'])).map((s) => s.key)).toEqual(['roles', 'permissions'])
  expect(adminSections(profile([], true)).length).toBe(5)
  expect(adminSections(profile(['orders/x:y']))).toEqual([])
})

test('the super admin of a system passes its checks, without any top-level section', () => {
  const p = { ...profile([]), super_apps: [{ code: 'orders', name: 'Orders' }] }
  expect(adminSections(p)).toEqual([])
  expect(resolveApp(app, 'hidden', p)).toEqual({})
  expect(resolveApp({ ...app, code: 'billing' }, 'hidden', p)).toEqual({ denied: true })
})

test('one menu: a group per app, then the top-level administration', () => {
  const t = (k: string) => k
  const apps = [{ ...app, name: 'Orders' }, { code: 'billing', name: 'Billing', pages: [{ path: 'invoices', title: 'Invoices', menu: true }] }]
  const menu = (p: Profile, path: string, standalone = false) => navGroups(apps, p, path, t, standalone).map((g) => `${g.key}: ${g.items.map((i) => (i.active ? `[${i.href}]` : i.href)).join(' ')}`)

  expect(menu(profile([], true), '/orders/list/12')).toEqual([
    'orders: /orders/refunds [/orders/list] /orders/_access',
    'billing: /billing/invoices /billing/_access',
    '_admin: /_admin/admins /_admin/roles /_admin/apps /_admin/permissions /_admin/audit',
  ])
  expect(menu(profile([], true), '/_admin/apps/orders')[2]).toContain('[/_admin/apps]')
  expect(menu(profile([]), '/billing/invoices')).toEqual(['orders: /orders/list', 'billing: [/billing/invoices]'])
  const lead = { ...profile([]), super_apps: [{ code: 'orders', name: 'Orders' }, { code: 'stock', name: 'Stock' }] }
  expect(menu(lead, '/stock/_access')).toEqual(['orders: /orders/refunds /orders/list /orders/_access', 'billing: /billing/invoices', 'stock: [/stock/_access]'])
  expect(menu(profile([], true), '/orders/list', true)).toEqual(['orders: /orders/refunds [/orders/list]', 'billing: /billing/invoices'])
})

test('apps are laid out by group, ungrouped ones last; search also matches the group', () => {
  const page = [{ path: 'home', title: 'Home', menu: true }]
  const apps = [{ code: 'a', name: 'A', pages: page }, { code: 'b', name: 'B', group: 'Trade', pages: page }, { code: 'c', name: 'C', group: 'Ops', pages: page }, { code: 'd', name: 'D', group: 'Trade', pages: page }]
  expect(byGroup(apps).map((g) => `${g.name}: ${g.items.map((a) => a.code).join(' ')}`)).toEqual(['Trade: b d', 'Ops: c', ': a'])
  const groups = navGroups(apps, profile([], true), '/b/home', (k) => k)
  expect(groups.find((g) => g.key === 'b')!.items.map((i) => !!i.manage)).toEqual([false, true])
  expect(filterGroups(groups, 'trade').map((g) => g.key)).toEqual(['b', 'd'])
})

test('every app has its own lasting colour', () => {
  const codes = ['orders', 'billing', 'users', 'goods', 'stock', 'shipping', 'marketing', 'support', 'risk', 'content', 'payments', 'message']
  expect(new Set(appHues(codes).values()).size).toBe(12)
  expect(appHues([...codes].reverse())).toEqual(appHues(codes))
  expect(appHues([...codes, 'report', 'zoo']).size).toBe(14)
  expect(navGroups([], profile([], true), '/', (k) => k)[0]!.hue).toBeUndefined()
})

test('menu search matches apps by name or code, and single pages', () => {
  const item = (label: string) => ({ label, href: `/${label}`, active: false })
  const groups = [{ key: 'orders', label: '订单系统', items: [item('订单列表'), item('退款审核')] }, { key: 'billing', label: '账务', items: [item('退款流水'), item('发票')] }]
  const found = (q: string) => filterGroups(groups, q).map((g) => [g.key, ...g.items.map((i) => i.label)])
  expect(found(' ')).toEqual([['orders', '订单列表', '退款审核'], ['billing', '退款流水', '发票']])
  expect(found('ORDER')).toEqual([['orders', '订单列表', '退款审核']])
  expect(found('退款')).toEqual([['orders', '退款审核'], ['billing', '退款流水']])
  expect(found('zzz')).toEqual([])
})

test('splitPath', () => {
  expect(splitPath('/orders/_access/')).toEqual(['orders', ACCESS])
  expect(splitPath('/orders/list/12')).toEqual(['orders', 'list/12'])
  expect(splitPath('/orders/')).toEqual(['orders', ''])
  expect(splitPath('/')).toEqual(['', ''])
})

test('every icon used by the admin sections, templates and examples exists', () => {
  const root = `${import.meta.dir}/../../..`
  const configs = [
    ...['react', 'vanilla'].map((t) => `${root}/packages/create-admingate/templates/${t}/admingate.config.ts`),
    ...readdirSync(`${root}/examples`).map((e) => `${root}/examples/${e}/admingate.config.ts`).filter((f) => Bun.file(f).size > 0),
  ]
  const used = [...ADMIN_SECTIONS.map((s) => s.icon), ...configs.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/icon: '(\w+)'/g)].map((m) => m[1]))]
  expect(used).toContain('form')
  for (const name of used) expect(ICONS[name]).toBeDefined()
})
