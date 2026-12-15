// Read by the app (src/app.ts) and by `admingate publish`. Keep it pure data.
export default {
  app: {
    code: '__APP_CODE__',
    name: "__APP_NAME__",
    pages: [
      { path: 'list', title: 'Orders', perm: 'order:view', menu: true, icon: 'list' },
      { path: 'refund', title: 'Approve refund', perm: 'refund:approve', menu: true, icon: 'form' },
    ],
  },
  environments: {
    staging: {
      server: 'https://admin-staging.example.com/api',
      apiBase: 'https://__APP_CODE__-api-staging.example.com',
      upload: { type: 'ssh', host: 'static-staging', dir: '/srv/admin/apps' },
    },
    production: {
      server: 'https://admin.example.com/api',
      apiBase: 'https://__APP_CODE__-api.example.com',
      upload: { type: 's3', bucket: 'admin-static', prefix: 'apps', region: 'us-east-1' },
    },
  },
}
