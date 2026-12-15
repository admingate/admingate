import { expect, test } from 'bun:test'
import type { Profile } from '@admingate/shell'
import { readdirSync, readFileSync } from 'node:fs'
import { adminSections, ADMIN_SECTIONS, ICONS, matchPage, resolveApp, splitPath } from '../src/route'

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
  expect(adminSections(profile([], true)).length).toBe(6)
  expect(adminSections(profile(['orders/x:y']))).toEqual([])
})

test('the super admin of a system passes its checks and sees only its management', () => {
  const p = { ...profile([]), super_apps: [{ code: 'orders', name: 'Orders' }] }
  expect(adminSections(p).map((s) => s.key)).toEqual(['apps'])
  expect(resolveApp(app, 'hidden', p)).toEqual({})
  expect(resolveApp({ ...app, code: 'billing' }, 'hidden', p)).toEqual({ denied: true })
})

test('splitPath', () => {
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
