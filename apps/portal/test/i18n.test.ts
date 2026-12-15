import { expect, test } from 'bun:test'
import { HubError } from '@admingate/shell'
import { createT, ERROR_CODES, errorText, pickLocale } from '../src/i18n'
import { loginError } from '../src/login'

test('messages: locale table, config overrides, placeholders, English fallback', () => {
  const t = createT('zh-CN', { 'zh-CN': { 'login.subtitle': '使用公司账号登录' } })
  expect(t('login.subtitle')).toBe('使用公司账号登录')
  expect(t('password.min', { n: 10 })).toBe('至少 10 个字符。')
  expect(t('err.no_such_code', {}, 'fallback')).toBe('fallback')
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

test('every server error code has its own message in both locales; unknown codes never show the server text', () => {
  const en = createT('en')
  const zh = createT('zh-CN')
  for (const code of ERROR_CODES) {
    const e = new HubError(400, code, 'raw english from the server')
    expect(errorText(en, e)).not.toBe(en('err.unknown'))
    expect(errorText(zh, e)).not.toBe(errorText(en, e))
    expect(errorText(zh, e)).not.toContain('raw english')
  }
  expect(errorText(zh, new HubError(400, 'wrong_password', 'old password is incorrect'))).toBe('当前密码不正确。')
  expect(errorText(zh, new HubError(418, 'http_418', "I'm a teapot"))).toBe(zh('err.unknown'))
  expect(errorText(en, new HubError(400, 'something_new', 'details'))).toBe('Something went wrong.')
})
