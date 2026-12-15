import { afterAll, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tmp = mkdtempSync(join(tmpdir(), 'create-admingate-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))
const ours = (dir) => {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((n) => n.includes('admingate'))
}
const run = (...args) => Bun.spawnSync(['bun', join(import.meta.dir, 'index.js'), ...args], { cwd: tmp })

test('react template: placeholders replaced, .gitignore restored', () => {
  const r = run('my-orders', '--code', 'orders', '--name', 'Orders "EU"')
  expect(r.exitCode).toBe(0)
  const dir = join(tmp, 'my-orders')
  const config = readFileSync(join(dir, 'admingate.config.ts'), 'utf8')
  expect(config).toContain(`code: 'orders'`)
  expect(config).toContain(`name: "Orders \\"EU\\""`)
  expect(existsSync(join(dir, '.gitignore'))).toBe(true)
  expect(existsSync(join(dir, '_gitignore'))).toBe(false)
  expect(existsSync(join(dir, 'src/pages/OrderList.tsx'))).toBe(true)
  expect(readFileSync(join(dir, 'src/pages/OrderList.tsx'), 'utf8')).toStartWith('// SAMPLE PAGE')
  expect(readFileSync(join(dir, 'README.md'), 'utf8')).toContain('## Sample pages')
  expect(readFileSync(join(dir, 'src/theme.ts'), 'utf8')).toContain(`export { system } from 'admingate/chakra'`)
  expect(readFileSync(join(dir, 'src/App.tsx'), 'utf8')).toContain(`import { system } from './theme'`)
  expect(readFileSync(join(dir, 'vite.config.ts'), 'utf8')).toContain('chunkSizeWarningLimit: 1024')
  expect(Bun.spawnSync(['grep', '-r', '__APP_', dir]).exitCode).toBe(1) // nothing left
  expect(ours(dir)).toEqual(['admingate'])
})

test('vanilla template, code defaults to the directory name', () => {
  expect(run('billing', '-t', 'vanilla').exitCode).toBe(0)
  expect(readFileSync(join(tmp, 'billing/admingate.config.ts'), 'utf8')).toContain(`code: 'billing'`)
  expect(readFileSync(join(tmp, 'billing/package.json'), 'utf8')).toContain('"name": "billing-admin"')
  expect(ours(join(tmp, 'billing'))).toEqual(['admingate'])
  expect(readFileSync(join(tmp, 'billing/vite.config.ts'), 'utf8')).toContain('chunkSizeWarningLimit: 1024')
  expect(readFileSync(join(tmp, 'billing/README.md'), 'utf8')).toContain('## Sample page')
})

test('rejects bad input', () => {
  expect(run('x1', '--code', 'Bad_Code').exitCode).toBe(1)
  expect(run('x2', '--code', 'api').exitCode).toBe(1)
  expect(run('x5', '--code', 'login').exitCode).toBe(1) // the portal's /login route
  expect(run('x3', '--code', 'ok-code', '--template', '../templates/react').exitCode).toBe(1)
  expect(run('x4', '--code', 'ok-code', '--template', 'vue').exitCode).toBe(1)
  expect(run('billing', '-t', 'vanilla').exitCode).toBe(1) // not empty
  expect(run().exitCode).toBe(1)
})
