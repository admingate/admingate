import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useParams } from 'react-router'
import { api, can, type Me, type Order } from './api'

const STATUS = { paid: '待发货', shipped: '已发货', refunding: '待退款', refunded: '已退款' }
const yuan = (cents: number) => (cents / 100).toLocaleString('zh-CN', { style: 'currency', currency: 'CNY' })
const Status = ({ order }: { order: Order }) => <span className={`status ${order.status}`}>{STATUS[order.status]}</span>

/** Reads path now and after every reload(). */
function useApi<T>(path: string) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const reload = useCallback(() => void api<T>(path).then((d) => (setData(d), setError('')), (e: Error) => setError(e.message)), [path])
  useEffect(reload, [reload])
  return { data, error, reload }
}

const State = ({ error, children }: { error: string; children?: ReactNode }) => <p className="state">{error ? `没能加载：${error}` : (children ?? '加载中…')}</p>

function List() {
  const [query, setQuery] = useState('')
  const { data, error } = useApi<{ items: Order[] }>(`/orders?q=${encodeURIComponent(query)}`)
  return (
    <>
      <header>
        <h1>订单列表</h1>
        <input type="search" placeholder="搜索订单号、客户、商品" aria-label="搜索订单" value={query} onChange={(e) => setQuery(e.target.value)} />
      </header>
      {!data || error ? <State error={error} /> : !data.items.length ? <State error="">没有符合的订单</State> : (
        <div className="scroll">
          <table>
            <thead><tr><th>订单号</th><th>客户</th><th>商品</th><th className="num">金额</th><th>状态</th><th>下单时间</th></tr></thead>
            <tbody>
              {data.items.map((o) => (
                <tr key={o.id}><td><Link to={`/list/${o.id}`}>{o.id}</Link></td><td>{o.customer}</td><td>{o.item}</td><td className="num">{yuan(o.cents)}</td><td><Status order={o} /></td><td>{o.at}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

function Detail() {
  const { id } = useParams()
  const { data: o, error } = useApi<Order>(`/orders/${id}`)
  return (
    <>
      <header><h1>订单 {id}</h1><Link to="/list">返回列表</Link></header>
      {!o || error ? <State error={error} /> : (
        <dl>
          <dt>客户</dt><dd>{o.customer}</dd><dt>商品</dt><dd>{o.item}</dd><dt>金额</dt><dd>{yuan(o.cents)}</dd><dt>状态</dt><dd><Status order={o} /></dd><dt>下单时间</dt><dd>{o.at}</dd>
          {o.reason && <><dt>退款原因</dt><dd>{o.reason}</dd></>}
        </dl>
      )}
    </>
  )
}

function Refunds({ me }: { me?: Me }) {
  const { data, error, reload } = useApi<{ items: Order[] }>('/refunds')
  const [failed, setFailed] = useState('')
  const approve = (o: Order) => api(`/refunds/${o.id}/approve`, 'POST').then(() => setFailed(''), (e: Error) => setFailed(e.message)).then(reload)
  return (
    <>
      <header><h1>退款审核</h1></header>
      {failed && <p className="failed" role="alert">{failed}</p>}
      {!data || error ? <State error={error} /> : (
        <ul>
          {data.items.map((o) => (
            <li key={o.id}>
              <div><strong>{o.customer}</strong>，{o.item}，{yuan(o.cents)}<p>{o.reason}</p></div>
              {o.status === 'refunding' ? (can(me, 'refund:approve') ? <button onClick={() => approve(o)}>同意退款</button> : <Status order={o} />) : <span className="state">{o.handled_by} 已同意</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

export function App() {
  const { data: me } = useApi<Me>('/_admingate/me')
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <main>
        <Routes>
          <Route path="/list" element={<List />} />
          <Route path="/list/:id" element={<Detail />} />
          <Route path="/refunds" element={<Refunds me={me} />} />
          <Route path="*" element={<Navigate to="/list" replace />} />
        </Routes>
      </main>
    </BrowserRouter>
  )
}
