import { expect, test } from 'bun:test'
import { allowed, byGroup, hueOf, matchPage, parseMenu, safeNext, splitPath, tabs } from '../src/route'

const pages = [{ path: 'list', title: 'L' }, { path: 'list/open', title: 'O' }, { path: 'r', title: 'R', perm: 'a:b', group: 'G' }, { path: 's', title: 'S', group: 'G' }]

test('the page of an address', () => {
  expect(splitPath('/orders/list/12')).toEqual(['orders', 'list/12'])
  expect(matchPage(pages, 'list/12?x=1')?.title).toBe('L')
  expect(matchPage(pages, 'list/open/')?.title).toBe('O')
  expect(matchPage(pages, 'listing')).toBeUndefined()
  expect(matchPage([{ path: '', title: 'Root' }, ...pages], 'x')?.title).toBe('Root')
  const hashed = [{ path: '#/list', title: 'L' }, { path: 'index.php?page=a', title: 'A' }, { path: 'index.php?page=ab', title: 'AB' }]
  expect(['#/list', '#/list/12', '#/list?x=1', '#/listing', 'index.php?page=ab', 'index.php?page=a&x=1', ''].map((r) => matchPage(hashed, r)?.title)).toEqual(['L', 'L', 'L', undefined, 'AB', 'A', undefined])
})

test('who sees a page', () => {
  const sys = { code: 'o', name: '', group: '', icon: '', admin: false, perms: ['a:b'] }
  expect(pages.every((p) => allowed(sys, p))).toBe(true)
  expect(allowed({ ...sys, perms: [] }, pages[2]!)).toBe(false)
  expect(allowed({ ...sys, perms: [], admin: true }, pages[2]!)).toBe(true)
})

test('tabs and groups keep the order', () => {
  expect(tabs(pages).map((x) => [x.title, x.pages.length])).toEqual([['L', 1], ['O', 1], ['G', 2]])
  expect(byGroup([{ group: '' }, { group: 'a' }, { group: 'b' }, { group: 'a' }]).map((g) => [g.name, g.items.length])).toEqual([['a', 2], ['b', 1], ['', 1]])
})

test('a menu that cannot be used is refused', () => {
  expect(parseMenu({ pages }).pages.length).toBe(4)
  for (const bad of [null, {}, { pages: [{}] }, { pages: [{ path: '/x', title: 'x' }] }, { pages: [{ path: '_users', title: 'x' }] }]) expect(() => parseMenu(bad)).toThrow()
})

test('after signing in only this shell is opened', () => {
  expect(safeNext('/orders/list?a=1#b')).toBe('/orders/list?a=1#b')
  for (const bad of [null, '', 'https://evil.test', '//evil.test', '/\\evil.test', 'javascript:alert(1)', '/login?next=/login']) expect(safeNext(bad)).toBe('/')
})

test('the first ten systems look different', () => {
  const hues = Array.from({ length: 10 }, (_, i) => hueOf(i + 1)).sort((a, b) => a - b)
  hues.forEach((h, i) => expect((i ? h : h + 360) - hues.at(i - 1)!).toBeGreaterThan(19))
})
