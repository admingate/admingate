import { expect, test } from 'bun:test'
import { HubError } from '@adminhub/shell'
import { createT, pickLocale } from '../src/i18n'
import { loginError } from '../src/login'

test('messages: locale table, config overrides, placeholders, English fallback', () => {
  const t = createT('zh-CN', { 'zh-CN': { 'login.subtitle': '使用公司账号登录' } })
  expect(t('login.subtitle')).toBe('使用公司账号登录')
  expect(t('password.min', { n: 10 })).toBe('至少 10 个字符。')
  expect(t('err.conflict', {}, 'username exists')).toBe('username exists')
  expect(createT('en')('app.failed', { name: 'Orders' })).toBe('Orders failed to load')
  expect(pickLocale('en')).toBe('en')
  expect(pickLocale('zh-CN')).toBe('zh-CN')
})

test('login errors map 401 / 423 / 429', () => {
  const t = createT('en')
  expect(loginError(t, new HubError(401, 'unauthenticated', ''))).toBe('Wrong username or password.')
  expect(loginError(t, new HubError(423, 'account_locked', ''))).toContain('locked')
  expect(loginError(t, new HubError(429, 'rate_limited', ''))).toContain('Too many attempts')
  expect(loginError(t, new TypeError('Failed to fetch'))).toBe('Cannot reach the server. Check your connection.')
})
