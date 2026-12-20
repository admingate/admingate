/** One system the signed-in account may enter. */
export interface MySystem {
  code: string
  name: string
  /** The name of its project; '' = in none. */
  project: string
  icon: string
  color: number
  admin: boolean
  perms: string[]
}
export interface Me {
  id: string
  username: string
  name: string
  /** Of the top level: manages systems and admins, enters no system. */
  top: boolean
  systems: MySystem[]
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message)
  }
}

/** Whom this tab shows. A change is sent in their name, and refused if someone else has signed in meanwhile. */
export const acting = { id: '' }

export async function api<R = void>(path: string, method = 'GET', body?: unknown): Promise<R> {
  let res: Response
  try {
    res = await fetch('/api' + path, {
      method,
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(method !== 'GET' && acting.id && { 'X-Admingate-As': acting.id }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'network', 'network')
  }
  if (res.ok) return (res.status === 204 ? undefined : await res.json()) as R
  const e = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
  if (e.error === 'someone_else') location.reload()
  throw new ApiError(res.status, e.error ?? 'unknown', e.message ?? res.statusText)
}
