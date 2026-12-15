import { expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AppContext } from '../src/index'
import { Can, ShellProvider, reactMount, usePermission, useShell } from '../src/react'

function fakeCtx(perms: string[]): AppContext {
  return {
    protocol: 1,
    code: 'orders',
    basePath: '/orders',
    apiBase: 'https://api.example.com',
    user: { id: 1, username: 'alice', name: 'Alice', isSuper: false },
    can: (p) => perms.includes(p.includes('/') ? p : `orders/${p}`),
    request: () => Promise.reject(new Error('unused')),
    getToken: async () => 'token',
    navigate: () => {},
    on: () => () => {},
  }
}

const render = (ctx: AppContext, node: ReactNode) =>
  renderToStaticMarkup(<ShellProvider ctx={ctx}>{node}</ShellProvider>)

test('Can renders children only with the permission', () => {
  const ctx = fakeCtx(['orders/refund:approve'])
  expect(render(ctx, <Can perm="refund:approve">yes</Can>)).toBe('yes')
  expect(render(ctx, <Can perm="orders/refund:approve">yes</Can>)).toBe('yes')
  expect(render(ctx, <Can perm="order:delete">yes</Can>)).toBe('')
  expect(render(ctx, <Can perm="order:delete" fallback="no">yes</Can>)).toBe('no')
})

test('useShell and usePermission read the context', () => {
  function Probe() {
    const ctx = useShell()
    return <>{`${ctx.user.name}:${usePermission('order:view')}`}</>
  }
  expect(render(fakeCtx(['orders/order:view']), <Probe />)).toBe('Alice:true')
  expect(render(fakeCtx([]), <Probe />)).toBe('Alice:false')
})

test('useShell outside a provider throws', () => {
  function Probe() {
    useShell()
    return null
  }
  expect(() => renderToStaticMarkup(<Probe />)).toThrow(/outside reactMount/)
})

test('reactMount returns mount and unmount', () => {
  const m = reactMount(() => null)
  expect(typeof m.mount).toBe('function')
  expect(typeof m.unmount).toBe('function')
  m.unmount({} as HTMLElement) // unknown element: no-op
})
