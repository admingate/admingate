#!/usr/bin/env node
// Runs the prebuilt Go binary from @admingate/cli-<os>-<arch> (an optionalDependency),
// falling back to ./platforms/<os>-<arch> built locally by build-platforms.ts.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const os = process.platform === 'win32' ? 'windows' : process.platform
const name = `${os}-${process.arch}`
const exe = os === 'windows' ? 'admingate.exe' : 'admingate'

let dir
try {
  dir = dirname(createRequire(import.meta.url).resolve(`@admingate/cli-${name}/package.json`))
} catch {
  dir = fileURLToPath(new URL(`./platforms/${name}`, import.meta.url))
}
const bin = join(dir, 'bin', exe)
if (!existsSync(bin)) {
  console.error(`admingate: no binary for ${name}. Reinstall admingate without --no-optional, or install @admingate/cli-${name}.`)
  process.exit(1)
}
const r = spawnSync(bin, process.argv.slice(2), { stdio: 'inherit' })
if (r.error) {
  console.error(`admingate: ${r.error.message}`)
  process.exit(1)
}
if (r.signal) process.kill(process.pid, r.signal)
process.exit(r.status ?? 1)
