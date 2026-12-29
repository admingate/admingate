import { expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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

test('a page with a parameter is left out, whatever its title is for', () => {
  const order = { path: ':id', meta: { title: 'Order' } }
  expect(menuOf([{ path: '/list', meta: { title: 'Orders' } }, { path: '/list/:id', meta: { title: 'Order' } }])).toEqual([{ path: 'list', title: 'Orders' }])
  expect(menuOf([{ path: 'list', meta: { title: 'Orders' }, children: [order] }])).toEqual([{ path: 'list', title: 'Orders' }])
})

test('what admin.json cannot hold is refused', () => {
  const deep = (n: number): { path: string; handle: { title: string }; children?: unknown[] } => ({ path: `p${n}`, handle: { title: `T${n}` }, ...(n < 4 ? { children: [deep(n + 1)] } : {}) })
  expect(() => menuOf([deep(1)] as never)).toThrow('three at most')
  expect(menuOf([deep(2)] as never)).toHaveLength(1)
  expect(() => menuOf([{ path: 'x', handle: { title: 1 } }])).toThrow('not text')
})

// The routes are read the way the project itself is built: with its aliases and its plugins.
test('vite build writes admin.json for a project with an alias and a plugin', () => {
  const example = join(import.meta.dir, '../../examples/orders-web')
  const dir = mkdtempSync(join(example, 'node_modules/.admingate-test-'))
  try {
    mkdirSync(join(dir, 'src/pages'), { recursive: true })
    symlinkSync(join(example, 'node_modules'), join(dir, 'node_modules'))
    const write = (name: string, text: string) => writeFileSync(join(dir, name), text)
    write('package.json', '{ "type": "module" }')
    write('index.html', '<script type="module" src="/src/routes.ts"></script>')
    write('src/pages/list.page', 'Orders')
    write('src/routes.ts', "import title from '@/pages/list.page'\nexport const routes = [{ path: 'list', handle: { title } }]\n")
    write('vite.config.ts', `import { admingate } from ${JSON.stringify(join(import.meta.dir, 'admingate.ts'))}
      const pages = { name: 'pages', transform: (text, id) => (id.endsWith('.page') ? 'export default ' + JSON.stringify(text) : null) }
      export default { base: '/app/x/', resolve: { alias: { '@': import.meta.dirname + '/src' } }, plugins: [pages, admingate({ routes: './src/routes.ts' })] }`)
    const r = Bun.spawnSync(['bun', 'x', 'vite', 'build'], { cwd: dir, stdin: 'ignore' })
    expect(r.exitCode, r.stderr.toString()).toBe(0)
    expect(JSON.parse(readFileSync(join(dir, 'dist/admin.json'), 'utf8'))).toEqual({ pages: [{ path: 'list', title: 'Orders' }] })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 30_000)
