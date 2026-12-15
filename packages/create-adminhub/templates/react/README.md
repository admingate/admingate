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
| `src/theme.ts` | The Chakra system from `@adminhub/chakra-theme` (same look as the portal); customize it here. |
| `src/pages/OrderList.tsx` | Sample list page (see below). |
| `src/pages/RefundForm.tsx` | Sample form page (see below). |

Inside components: `useShell()` returns the AppContext (`request`, `can`, `user`, `navigate`, `on`),
`usePermission('refund:approve')` returns a boolean, and `<Can perm="refund:approve">` hides what the user
may not use. Hiding is cosmetic: your backend must check permissions too (AdminHub SDK or gateway authz).

## Sample pages

`src/pages/OrderList.tsx` and `src/pages/RefundForm.tsx` are samples, whatever app code you chose: they
are the "Orders" / "Approve refund" pages of the example orders backend
([`examples/orders-backend-go`](https://github.com/adminhub-dev/adminhub/tree/main/examples/orders-backend-go),
started with `docker compose --profile example up` in the AdminHub repo's `deploy/`), with its permissions
`order:view` and `refund:approve`. They show a list (search, pagination, loading/empty/error states, a
permission-gated action) and a form (validation, submit, 403/404/409 handling). Replace them with your own
pages, and update `pages` in `adminhub.config.ts`, the routes in `src/App.tsx` and your backend's `adminhub.yaml`.

API they call: `GET /admin/orders?q=&page=&page_size=` →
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
