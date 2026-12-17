// Only for development: serves these files and sends everything else to a running AdminGate, see
// ../orders-web/vite.config.ts. Run `bunx vite`, then open http://localhost:5173/billing/bills.html
const base = '/app/billing/'
const admingate = process.env.ADMINGATE ?? 'http://localhost:8000'
const api = process.env.API

const toAdmingate = {
  target: admingate,
  changeOrigin: true,
  headers: { origin: admingate },
  configure: (proxy) => proxy.on('proxyRes', (res) => {
    res.headers['set-cookie'] = res.headers['set-cookie']?.map((c) => c.replace(/; *secure/gi, ''))
  }),
}

export default {
  base,
  appType: 'mpa',
  server: {
    proxy: {
      [`^${base}api/`]: api ? { target: api, changeOrigin: true, rewrite: (p) => p.slice(`${base}api`.length) } : toAdmingate,
      [`^/(?!${base.slice(1)})`]: toAdmingate,
    },
  },
}
