import { expect, test } from 'bun:test'
import { menuOf } from './admingate'

test('titled routes become pages, nested ones folders', () => {
  expect(
    menuOf([
      { path: '/list', handle: { title: 'Orders', perm: 'order:view' } },
      { path: '/list/:id' },
      {
        path: 'settings',
        handle: { title: 'Settings' },
        children: [
          { index: true, handle: { title: 'Shop' } },
          { path: 'print', meta: { title: 'Printing' }, children: [{ path: 'templates', meta: { title: 'Templates', perm: 'print:edit' } }] },
        ],
      },
      { path: '*' },
    ]),
  ).toEqual([
    { path: 'list', title: 'Orders', perm: 'order:view' },
    { title: 'Settings', children: [{ path: 'settings', title: 'Shop' }, { title: 'Printing', children: [{ path: 'settings/print/templates', title: 'Templates', perm: 'print:edit' }] }] },
  ])
})

test('a route without a title passes its pages up', () => {
  expect(menuOf([{ path: '/', children: [{ path: 'a', handle: { title: 'A' } }, { path: '/b', handle: { title: 'B' } }] }])).toEqual([
    { path: 'a', title: 'A' },
    { path: 'b', title: 'B' },
  ])
})

test('what admin.json cannot hold is refused', () => {
  expect(() => menuOf([{ path: 'list/:id', handle: { title: 'Order' } }])).toThrow('parameter')
  const deep = (n: number): { path: string; handle: { title: string }; children?: unknown[] } => ({ path: `p${n}`, handle: { title: `T${n}` }, ...(n < 4 ? { children: [deep(n + 1)] } : {}) })
  expect(() => menuOf([deep(1)] as never)).toThrow('three at most')
  expect(menuOf([deep(2)] as never)).toHaveLength(1)
  expect(() => menuOf([{ path: 'x', handle: { title: 1 } }])).toThrow('not text')
})
