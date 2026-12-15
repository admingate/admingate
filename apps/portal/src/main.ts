import { start } from './start'

const config = await fetch('/config.json')
  .then((r) => (r.ok ? r.json() : {}))
  .catch(() => ({}))
await start({ container: document.body, config })
