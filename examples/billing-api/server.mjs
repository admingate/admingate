// The backend of the example system "billing", without an SDK: what any language has to do.
//
//   ADMINGATE_URL=http://localhost:8000 node server.mjs    behind AdminGate
//   ADMINGATE_DEV=all node server.mjs                      alone, on this machine only
import { createPublicKey, verify } from 'node:crypto'
import { createServer } from 'node:http'

const APP = 'billing'
const { ADMINGATE_URL, ADMINGATE_DEV } = process.env
if (!ADMINGATE_URL === !ADMINGATE_DEV) throw new Error('set either ADMINGATE_URL or ADMINGATE_DEV')

const PERMS = [
  { code: 'bill:view', name: '查看账单' },
  { code: 'bill:export', name: '导出账单' },
]

// The data of a real system is in its database.
const bills = [
  { id: 'INV-2291', company: '青禾贸易', month: '2026-12', cents: 1286000, paid: false },
  { id: 'INV-2290', company: '远山科技', month: '2026-12', cents: 734000, paid: true },
  { id: 'INV-2287', company: '白鹭设计', month: '2026-11', cents: 420000, paid: true },
  { id: 'INV-2284', company: '青禾贸易', month: '2026-11', cents: 1190000, paid: true },
  { id: 'INV-2279', company: '南桥物流', month: '2026-10', cents: 958000, paid: false },
]

// ---- who is asking: the JWT in X-Admingate-User ----

const readKeys = async () => {
  const res = await fetch(`${ADMINGATE_URL}/api/jwks.json`, { signal: AbortSignal.timeout(5000) })
  return new Map((await res.json()).keys.map((k) => [k.kid, createPublicKey({ key: k, format: 'jwk' })]))
}
let keys // a promise, so that requests arriving together ask once
let asked = 0
async function keyOf(kid) {
  let key = (await keys?.catch(() => null))?.get(kid)
  if (!key && Date.now() - asked > 5000) {
    asked = Date.now()
    keys = readKeys()
  }
  return key ?? (await keys).get(kid) // throws if AdminGate cannot be reached
}
const part = (s) => JSON.parse(Buffer.from(s, 'base64url'))

/** Who the request is from; null if that cannot be told. */
async function userOf(req) {
  if (ADMINGATE_DEV) {
    const perms = ADMINGATE_DEV === 'all' ? [] : ADMINGATE_DEV.split(',')
    return { id: '0', username: 'dev', name: 'Developer', admin: ADMINGATE_DEV === 'all', perms }
  }
  const [head, body, sig] = (req.headers['x-admingate-user'] ?? '').split('.')
  let kid
  try {
    const h = part(head)
    if (h.alg !== 'EdDSA') return null
    kid = h.kid
  } catch {
    return null
  }
  const key = await keyOf(kid)
  try {
    if (!key || !verify(null, Buffer.from(`${head}.${body}`), key, Buffer.from(sig, 'base64url'))) return null
    const c = part(body)
    // aud: an identity made for another system must not work here.
    if (c.iss !== 'admingate' || c.aud !== APP || !(c.exp + 30 > Date.now() / 1000)) return null
    return { id: c.sub, username: c.username, name: c.name, admin: c.admin, perms: c.perms }
  } catch {
    return null
  }
}

// ---- the routes, each with the permission it takes; null = whoever may enter the system ----

const routes = {
  'GET /_admingate/me': [null, (user) => user],
  'GET /_admingate/manifest': [null, () => ({ app: APP, perms: PERMS })],
  'GET /bills': ['bill:view', () => ({ items: bills })],
  'GET /bills.csv': ['bill:export', () => ['编号,客户,月份,金额,状态', ...bills.map((b) => [b.id, b.company, b.month, (b.cents / 100).toFixed(2), b.paid ? '已付' : '未付'].join())].join('\n')],
}

createServer(async (req, res) => {
  const reply = (status, v) => {
    const csv = typeof v === 'string'
    res.writeHead(status, csv ? { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="bills.csv"' } : { 'Content-Type': 'application/json' })
    res.end(csv ? `﻿${v}` : JSON.stringify(v))
  }
  let user
  try {
    user = await userOf(req)
  } catch {
    return reply(503, { error: 'admingate_unreachable' })
  }
  if (!user) return reply(401, { error: 'unauthenticated' })
  const [perm, run] = routes[`${req.method} ${req.url.split('?')[0]}`] ?? []
  if (!run) return reply(404, { error: 'not_found' })
  if (perm && !user.admin && !user.perms.includes(perm)) return reply(403, { error: 'forbidden', message: `missing permission ${perm}` })
  reply(200, run(user))
}).listen(9100, ADMINGATE_DEV ? '127.0.0.1' : undefined, () => console.log('billing-api on :9100'))
