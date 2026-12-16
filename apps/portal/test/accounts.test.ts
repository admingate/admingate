import { expect, test } from 'bun:test'
import { accessOf, matches, NO_FILTER, sections, type Filter, type Row } from '../src/accounts'
import type { AdminInfo, Role } from '../src/admins'

const APPS = ['billing', 'orders']
const TOP: Role[] = [{ id: 7, name: 'Finance', description: '', permissions: ['billing/invoice:view', 'admingate/audit:read'], created_at: '', updated_at: '' }]
const row = (id: number, username: string, p: Partial<AdminInfo> = {}): Row => {
  const admin: AdminInfo = { id, username, name: username.toUpperCase(), enabled: true, is_super: false, role_ids: [], super_apps: [], app_roles: [], locked_until: null, created_at: '', updated_at: '', ...p }
  return { admin, access: accessOf(admin, TOP, APPS) }
}
const rows = [
  row(1, 'root', { is_super: true }),
  row(2, 'orders-lead', { super_apps: ['orders'], app_roles: ['billing/Clerk'] }),
  row(3, 'orders-clerk', { app_roles: ['orders/Support/night'] }),
  row(4, 'auditor', { role_ids: [7] }),
  row(5, 'newcomer', { enabled: false }),
  row(6, 'billing-lead', { super_apps: ['billing'], locked_until: '2999-01-01T00:00:00Z' }),
]
const pick = (f: Partial<Filter>) => rows.filter((r) => matches(r, { ...NO_FILTER, ...f })).map((r) => r.admin.id)

test('access is gathered per app, top level first', () => {
  expect(rows[1]!.access.map((x) => [x.app, x.super, x.roles])).toEqual([['billing', false, ['Clerk']], ['orders', true, []]])
  expect(rows[2]!.access[0]).toEqual({ app: 'orders', super: false, roles: ['Support/night'], viaTop: false })
  // a top-level role counts in the apps it reaches, AdminGate's own permissions are not an app
  expect(rows[3]!.access.map((x) => [x.app, x.viaTop])).toEqual([['', false], ['billing', true]])
})

test('filters', () => {
  expect(pick({})).toEqual([1, 2, 3, 4, 5, 6])
  expect(pick({ app: 'orders' })).toEqual([2, 3])
  expect(pick({ app: 'billing' })).toEqual([2, 4, 6])
  expect(pick({ app: '' })).toEqual([1, 4])
  expect(pick({ app: 'billing', kind: 'super' })).toEqual([6]) // 2 is super of orders only
  expect(pick({ app: 'billing', kind: 'member' })).toEqual([2, 4])
  expect(pick({ kind: 'none' })).toEqual([5])
  expect(pick({ role: 'orders/Support/night' })).toEqual([3])
  expect(pick({ status: 'disabled' })).toEqual([5])
  expect(pick({ status: 'locked' })).toEqual([6])
  expect(pick({ query: ' ORDERS ', app: 'orders', kind: 'member' })).toEqual([3])
})

test('accounts are listed app by app, super admins first', () => {
  const ids = (f: Partial<Filter>) => sections(rows, APPS, { ...NO_FILTER, ...f }).map((s) => [s.app, ...s.rows.map((r) => r.admin.id)])
  expect(ids({})).toEqual([['', 1, 4], ['billing', 6, 2, 4], ['orders', 2, 3], [null, 5]])
  expect(ids({ app: 'billing' })).toEqual([['billing', 6, 2, 4]])
  expect(ids({ kind: 'super' })).toEqual([['', 1], ['billing', 6], ['orders', 2]]) // 2 only where it is super
  expect(ids({ kind: 'none' })).toEqual([[null, 5]])
  expect(ids({ role: 'billing/Clerk' })).toEqual([['billing', 2]])
  expect(ids({ status: 'disabled' })).toEqual([[null, 5]])
})
