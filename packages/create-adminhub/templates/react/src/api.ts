/** A readable message for a failed response. 401 never gets here: ctx.request() refreshes or shows the login screen. */
export async function errorText(res: Response): Promise<string> {
  if (res.status === 403) return "You don't have permission to do this."
  if (res.status === 404) return 'Not found.'
  if (res.status === 409) return 'The order is not awaiting refund approval.'
  const body = await res.json().catch(() => null)
  return body?.message ?? body?.error ?? `Request failed (HTTP ${res.status})`
}

export interface Order {
  id: string
  customer: string
  /** Major units, at most 2 decimals. */
  amount: number
  status: 'pending' | 'paid' | 'refund_requested' | 'refunded'
  created_at: string
}
