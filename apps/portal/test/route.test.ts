import { expect, test } from 'bun:test'
import type { Profile } from '@adminhub/shell'
import { adminSections, matchPage, resolveApp, splitPath } from '../src/route'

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

test('admin sections follow adminhub permissions', () => {
  expect(adminSections(profile(['adminhub/roles:read'])).map((s) => s.key)).toEqual(['roles', 'permissions'])
  expect(adminSections(profile([], true)).length).toBe(5)
  expect(adminSections(profile(['orders/x:y']))).toEqual([])
})

test('splitPath', () => {
  expect(splitPath('/orders/list/12')).toEqual(['orders', 'list/12'])
  expect(splitPath('/orders/')).toEqual(['orders', ''])
  expect(splitPath('/')).toEqual(['', ''])
})
