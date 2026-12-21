import { Navigate, type RouteObject } from 'react-router'
import { Detail, List, Refunds } from './app'

// The menu in AdminGate comes from here: a route with a title in `handle` is a page (vite.config.ts writes admin.json).
export const routes: RouteObject[] = [
  { path: 'list', element: <List />, handle: { title: '订单列表', perm: 'order:view' } },
  { path: 'list/:id', element: <Detail /> },
  { path: 'refunds', element: <Refunds />, handle: { title: '退款审核', perm: 'refund:view' } },
  { path: '*', element: <Navigate to="/list" replace /> },
]
