// Read by the app (src/app.ts) and by `admingate publish`. Keep it pure data.
export default {
  app: {
    code: 'billing',
    name: "Billing",
    pages: [{ path: 'invoices', title: 'Invoices', perm: 'invoice:view', menu: true, icon: 'list' }],
  },
  environments: {
    // docker compose try-out environment (deploy/docker-compose.yml)
    local: {
      server: 'http://localhost:8000/api',
      apiBase: '',
      upload: { type: 'dir', dir: '../../deploy/data/apps' },
    },
    staging: {
      server: 'https://admin-staging.example.com/api',
      apiBase: 'https://billing-api-staging.example.com',
      upload: { type: 'ssh', host: 'static-staging', dir: '/srv/admin/apps' },
    },
    production: {
      server: 'https://admin.example.com/api',
      apiBase: 'https://billing-api.example.com',
      upload: { type: 's3', bucket: 'admin-static', prefix: 'apps', region: 'us-east-1' },
    },
  },
}
