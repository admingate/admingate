import { afterAll, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tmp = mkdtempSync(join(tmpdir(), 'create-adminhub-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))
const run = (...args) => Bun.spawnSync(['bun', join(import.meta.dir, 'index.js'), ...args], { cwd: tmp })

test('react template: placeholders replaced, .gitignore restored', () => {
  const r = run('my-orders', '--code', 'orders', '--name', 'Orders "EU"')
  expect(r.exitCode).toBe(0)
  const dir = join(tmp, 'my-orders')
  const config = readFileSync(join(dir, 'adminhub.config.ts'), 'utf8')
  expect(config).toContain(`code: 'orders'`)
  expect(config).toContain(`name: "Orders \\"EU\\""`)
  expect(existsSync(join(dir, '.gitignore'))).toBe(true)
  expect(existsSync(join(dir, '_gitignore'))).toBe(false)
  expect(existsSync(join(dir, 'src/pages/OrderList.tsx'))).toBe(true)
  expect(Bun.spawnSync(['grep', '-r', '__APP_', dir]).exitCode).toBe(1) // nothing left
})

test('vanilla template, code defaults to the directory name', () => {
  expect(run('billing', '-t', 'vanilla').exitCode).toBe(0)
  expect(readFileSync(join(tmp, 'billing/adminhub.config.ts'), 'utf8')).toContain(`code: 'billing'`)
  expect(readFileSync(join(tmp, 'billing/package.json'), 'utf8')).toContain('"name": "billing-admin"')
})

test('rejects bad input', () => {
  expect(run('x1', '--code', 'Bad_Code').exitCode).toBe(1)
  expect(run('x2', '--code', 'api').exitCode).toBe(1)
  expect(run('x3', '--code', 'ok-code', '--template', '../templates/react').exitCode).toBe(1)
  expect(run('x4', '--code', 'ok-code', '--template', 'vue').exitCode).toBe(1)
  expect(run('billing', '-t', 'vanilla').exitCode).toBe(1) // not empty
  expect(run().exitCode).toBe(1)
})
