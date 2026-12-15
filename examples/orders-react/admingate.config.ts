// Read by the app (src/app.ts) and by `admingate publish`. Keep it pure data.
export default {
  app: {
    code: 'orders',
    name: "Orders",
    pages: [
      { path: 'list', title: 'Orders', perm: 'order:view', menu: true, icon: 'list' },
      { path: 'refund', title: 'Approve refund', perm: 'refund:approve', menu: true, icon: 'form' },
    ],
  },
  environments: {
    // docker compose try-out environment (deploy/docker-compose.yml)
    local: {
      server: 'http://localhost:8000/api',
      apiBase: 'http://localhost:9000',
      upload: { type: 'dir', dir: '../../deploy/data/apps' },
    },
    staging: {
      server: 'https://admin-staging.example.com/api',
      apiBase: 'https://orders-api-staging.example.com',
      upload: { type: 'ssh', host: 'static-staging', dir: '/srv/admin/apps' },
    },
    production: {
      server: 'https://admin.example.com/api',
      apiBase: 'https://orders-api.example.com',
      upload: { type: 's3', bucket: 'admin-static', prefix: 'apps', region: 'us-east-1' },
    },
  },
}
