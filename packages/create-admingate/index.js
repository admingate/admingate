#!/usr/bin/env node
// bun create admingate <dir> [--template react|vanilla] [--code orders] [--name "Orders"]
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const fail = (msg) => {
  console.error(`create-admingate: ${msg}`)
  process.exit(1)
}

let args
try {
  args = parseArgs({
    allowPositionals: true,
    options: { template: { type: 'string', short: 't', default: 'react' }, code: { type: 'string' }, name: { type: 'string' } },
  })
} catch (e) {
  fail(e.message)
}
const dir = args.positionals[0]
if (!dir) fail('usage: bun create admingate <dir> [--template react|vanilla] [--code <app code>] [--name <display name>]')

const code = args.values.code ?? basename(resolve(dir)).toLowerCase()
if (!/^[a-z][a-z0-9-]{1,31}$/.test(code) || ['admingate', 'api', 'apps', 'assets', 'login'].includes(code))
  fail(`invalid app code "${code}": use 2-32 chars of a-z, 0-9, "-", starting with a letter (not admingate/api/apps/assets/login); pass --code`)
const name = args.values.name ?? code[0].toUpperCase() + code.slice(1)

const tpl = args.values.template
const template = fileURLToPath(new URL(`./templates/${tpl}`, import.meta.url))
if (!/^[a-z]+$/.test(tpl) || !existsSync(template)) fail(`unknown template "${tpl}" (react, vanilla)`)
if (existsSync(dir) && readdirSync(dir).length) fail(`${dir} is not empty`)

cpSync(template, dir, { recursive: true })
renameSync(join(dir, '_gitignore'), join(dir, '.gitignore')) // npm drops .gitignore files from packages
for (const f of readdirSync(dir, { recursive: true })) {
  const p = join(dir, f)
  if (!statSync(p).isFile()) continue
  const text = readFileSync(p, 'utf8')
  // The name sits in a double-quoted TS string (and Markdown), so JSON escaping keeps it valid.
  const out = text.replaceAll('__APP_CODE__', code).replaceAll('__APP_NAME__', JSON.stringify(name).slice(1, -1))
  if (out !== text) writeFileSync(p, out)
}

console.log(`Created ${name} (${code}) in ${dir} from the ${tpl} template.

Next steps:
  cd ${dir}
  bun install
  # set VITE_ADMINGATE_SERVER / VITE_API_BASE in .env.development
  bun run dev
  bunx admingate publish --env staging   # after editing environments in admingate.config.ts
`)
