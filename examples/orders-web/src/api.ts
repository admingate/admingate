// import.meta.env.BASE_URL is /app/orders/, so this is /app/orders/api/… both here and in production.
// There is nothing to do about signing in: AdminGate does it, and the browser sends its cookie by itself.
export async function api<T>(path: string, method = 'GET'): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}api${path}`, { method })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.message ?? `${res.status}`)
  return body
}

export interface Me {
  name: string
  admin: boolean
  perms: string[]
}
/** Whether to show a button. The backend checks every request again. */
export const can = (me: Me | undefined, perm: string) => !!me && (me.admin || me.perms.includes(perm))

export interface Order {
  id: string
  customer: string
  item: string
  cents: number
  status: 'paid' | 'shipped' | 'refunding' | 'refunded'
  at: string
  reason?: string
  handled_by?: string
}
