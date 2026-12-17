import { afterEach, expect, test } from 'bun:test'
import { remember, rememberedUsername } from '../src/remember'

const g = globalThis as Record<string, unknown>
const items = new Map<string, string>()
const calls: unknown[] = []
const storage = { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) }
const credentials = { store: async (c: unknown) => void calls.push(c), preventSilentAccess: async () => void calls.push('no silent access') }
class PasswordCredential {
  constructor(public init: unknown) {}
}
const setup = (ctor?: unknown, ls: unknown = storage) => {
  Object.defineProperty(g, 'localStorage', { value: ls, configurable: true })
  Object.defineProperty(navigator, 'credentials', { value: credentials, configurable: true })
  g.PasswordCredential = ctor
}
afterEach(() => {
  items.clear()
  calls.length = 0
  delete g.PasswordCredential
})

test('the password goes to the password manager and never to localStorage', async () => {
  setup(PasswordCredential)
  await remember(true, 'alice', 'secret-password')
  expect(rememberedUsername()).toBe('alice')
  expect([...items.values()].join()).not.toContain('secret-password')
  expect(calls).toEqual([new PasswordCredential({ id: 'alice', password: 'secret-password' }), 'no silent access'])
})

test('unchecked: forgets the username and stores nothing', async () => {
  setup(PasswordCredential)
  items.set('admingate.username', 'alice')
  await remember(false, 'alice', 'secret-password')
  expect(rememberedUsername()).toBe('')
  expect(calls).toEqual([])
})

test('works without the Credential Management API, and never fails the sign-in', async () => {
  setup()
  await remember(true, 'alice', 'secret-password')
  expect(rememberedUsername()).toBe('alice')
  const blocked = () => { throw new Error('SecurityError') }
  setup(PasswordCredential, { getItem: blocked, setItem: blocked, removeItem: blocked })
  await remember(true, 'alice', 'secret-password')
  expect(rememberedUsername()).toBe('')
})
