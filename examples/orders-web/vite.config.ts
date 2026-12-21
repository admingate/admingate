import react from '@vitejs/plugin-react'
import { defineConfig, type ProxyOptions } from 'vite'
import { admingate as menu } from '../../sdk/vite/admingate' // in your project: a copy of that file

// The same address in development and in production: /app/<code>/.
const base = '/app/orders/'

// bun dev, then open http://localhost:5173/orders/list
//   The pages are the ones on this machine. The shell, the sign-in and the API are those of a running AdminGate:
//     ADMINGATE=https://admin.staging.example.com bun dev
//   With a backend on this machine as well:
//     API=http://localhost:9000 bun dev
//   Without any AdminGate open http://localhost:5173/app/orders/ instead: no shell, no sign-in.
const admingate = process.env.ADMINGATE ?? 'http://localhost:8000'
const api = process.env.API

const toAdmingate: ProxyOptions = {
  target: admingate,
  changeOrigin: true,
  ws: true,
  headers: { origin: admingate },
  // The session cookie is marked Secure, and localhost is plain http.
  configure: (proxy) => proxy.on('proxyRes', (res) => {
    res.headers['set-cookie'] = res.headers['set-cookie']?.map((c) => c.replace(/; *secure/gi, ''))
  }),
}

export default defineConfig({
  base,
  plugins: [react(), menu({ routes: './src/routes.tsx' })], // writes admin.json from the routes
  server: {
    allowedHosts: ['host.docker.internal'], // an AdminGate in Docker that uses this dev server as the frontend
    proxy: {
      [`^${base}api/`]: api ? { target: api, changeOrigin: true, ws: true, rewrite: (p) => p.slice(`${base}api`.length) } : toAdmingate,
      [`^/(?!${base.slice(1)})`]: toAdmingate,
    },
  },
})
