// The page is at /app/billing/…, so "api/…" next to it is this system's backend, through AdminGate.
export async function api(path) {
  const res = await fetch(`api${path}`)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.message ?? res.status)
  return body
}
/** Whether to show something. The backend checks every request again. */
export async function can(perm) {
  const me = await api('/_admingate/me')
  return me.admin || me.perms.includes(perm)
}
export const yuan = (cents) => (cents / 100).toLocaleString('zh-CN', { style: 'currency', currency: 'CNY' })
export function cell(text, className = '') {
  const td = document.createElement('td')
  td.textContent = text
  td.className = className
  return td
}
