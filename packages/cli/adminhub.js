#!/usr/bin/env node
// Runs the prebuilt Go binary from @adminhub/cli-<os>-<arch> (an optionalDependency),
// falling back to ./platforms/<os>-<arch> built locally by build-platforms.ts.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const os = process.platform === 'win32' ? 'windows' : process.platform
const name = `${os}-${process.arch}`
const exe = os === 'windows' ? 'adminhub.exe' : 'adminhub'

let dir
try {
  dir = dirname(createRequire(import.meta.url).resolve(`@adminhub/cli-${name}/package.json`))
} catch {
  dir = fileURLToPath(new URL(`./platforms/${name}`, import.meta.url))
}
const bin = join(dir, 'bin', exe)
if (!existsSync(bin)) {
  console.error(`adminhub: no binary for ${name}. Reinstall @adminhub/cli without --no-optional, or install @adminhub/cli-${name}.`)
  process.exit(1)
}
const r = spawnSync(bin, process.argv.slice(2), { stdio: 'inherit' })
if (r.error) {
  console.error(`adminhub: ${r.error.message}`)
  process.exit(1)
}
if (r.signal) process.kill(process.pid, r.signal)
process.exit(r.status ?? 1)
