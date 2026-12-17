import { expect, test } from 'bun:test'
import { messages } from '../src/i18n'

test('both languages have the same texts with the same blanks', () => {
  const blanks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort()
  expect(Object.keys(messages.zh).sort()).toEqual(Object.keys(messages.en).sort())
  for (const [k, v] of Object.entries(messages.en)) expect([k, blanks(messages.zh[k as keyof typeof messages.en])]).toEqual([k, blanks(v)])
})
