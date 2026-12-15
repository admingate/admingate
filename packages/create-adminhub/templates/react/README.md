# __APP_NAME__

An [AdminHub](https://github.com/adminhub-dev/adminhub) sub-app (protocol 1): React 19, Chakra UI 3, react-router 7.

## Develop

```sh
bun install
bun run dev
```

`bun run dev` opens the app inside a local portal frame (standalone mode). It logs in against
`VITE_ADMINHUB_SERVER` and calls your backend at `VITE_API_BASE` (see `.env.development`; put personal
overrides in `.env.development.local`). The AdminHub server must list `http://localhost:5173` in
`ADMINHUB_DEV_LOGIN_ORIGINS`, and your backend must allow CORS from it.

## Files

| File | What it is |
| --- | --- |
| `adminhub.config.ts` | App code, name, pages (menu + page permissions) and deploy environments. Pure data, read by the app and by `adminhub publish`. |
| `src/app.ts` | Build entry. `defineApp(...)` + `reactMount(App)`; its default export is what the portal mounts. |
| `src/main.tsx` | Dev-only entry used by `index.html`: `runStandalone(app)`. |
| `src/App.tsx` | Chakra provider, router (`basename` = `ctx.basePath`), routes. |
| `src/pages/OrderList.tsx` | Example list: search, pagination, loading/empty/error states, permission-gated action. |
| `src/pages/RefundForm.tsx` | Example form: validation, submit, 403/404/409 handling. |

Inside components: `useShell()` returns the AppContext (`request`, `can`, `user`, `navigate`, `on`),
`usePermission('refund:approve')` returns a boolean, and `<Can perm="refund:approve">` hides what the user
may not use. Hiding is cosmetic: your backend must check permissions too (AdminHub SDK or gateway authz).

Example backend API used by the pages: `GET /admin/orders?q=&page=&page_size=` →
`{"items":[{"id","customer","amount","status","created_at"}],"total"}`, `GET /admin/orders/{id}`,
`POST /admin/refunds/{id}/approve`.

## Publish

```sh
bun run typecheck
bunx adminhub publish --env staging      # builds, uploads dist/ and registers the version
bunx adminhub versions --env staging
bunx adminhub rollback --env staging <version>
```

In CI set `ADMINHUB_PUBLISH_KEY`; otherwise the CLI asks for your username and password.
