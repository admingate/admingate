# __APP_NAME__

An [AdminHub](https://github.com/adminhub-dev/adminhub) sub-app (protocol 1) without a framework.

## Develop

```sh
bun install
bun run dev
```

`bun run dev` opens the app inside a local portal frame (standalone mode), logged in against
`VITE_ADMINHUB_SERVER` (see `.env.development`). The AdminHub server must list `http://localhost:5173` in
`ADMINHUB_DEV_LOGIN_ORIGINS`.

## Files

| File | What it is |
| --- | --- |
| `adminhub.config.ts` | App code, name, pages and deploy environments. Pure data, read by the app and by `adminhub publish`. |
| `src/app.ts` | Build entry: `defineApp({ ...config.app, mount, unmount })`. Renders a table, re-renders on the `profile` event, shows an action only when `ctx.can('invoice:export')`. |
| `src/data.ts` | In-memory sample data, loaded as a separate chunk. Replace with `ctx.request('/admin/...')` calls to your backend (`VITE_API_BASE`). |
| `src/main.ts` | Dev-only entry used by `index.html`: `runStandalone(app)`. |

`mount(el, ctx)` may render anything into `el`; `unmount(el)` must remove it and stop listeners.

## Sample page

The "Invoices" page (`src/app.ts`, data in `src/data.ts`, permissions `invoice:view` / `invoice:export`) is a
sample, whatever app code you chose. Replace the rendering in `mount` and the in-memory data with calls to
your backend (`ctx.request('/admin/...')`), and update `pages` in `adminhub.config.ts`.

## Publish

```sh
bun run typecheck
bunx adminhub publish --env staging
```

In CI set `ADMINHUB_PUBLISH_KEY`; otherwise the CLI asks for your username and password.
