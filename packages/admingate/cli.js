#!/usr/bin/env node
// Runs the Go CLI. The first run downloads the binary of this version and platform from the GitHub
// release into the user cache directory. Every run checks it against SHA256SUMS, which ships in this
// npm package (written by scripts/publish-npm.sh); anything that does not match is never executed.
//   ADMINGATE_CLI_BINARY    run this local binary instead: no download, no check
//   ADMINGATE_CLI_BASE_URL  mirror of https://github.com/admingate/admingate/releases/download (still checked)
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const OFFLINE = 'Offline or blocked? Download the binary yourself and point ADMINGATE_CLI_BINARY at it, or set ADMINGATE_CLI_BASE_URL to a mirror.'

class CliError extends Error {}
const sha256 = (data) => createHash('sha256').update(data).digest('hex')

function cacheRoot() {
  if (process.platform === 'win32') return process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches')
  return process.env.XDG_CACHE_HOME || join(homedir(), '.cache')
}

function expectedSum(asset) {
  let table = ''
  try {
    table = readFileSync(new URL('SHA256SUMS', import.meta.url), 'utf8')
  } catch {} // reported below, like a table without this asset
  const sum = table.match(new RegExp(`^([0-9a-f]{64}) [ *]${asset.replaceAll('.', '\\.')}$`, 'm'))?.[1]
  if (!sum) throw new CliError(`no checksum for ${asset} in this installation, refusing to run an unverified binary.
Reinstall the admingate package. In a source checkout, build the CLI (go build -o bin/admingate ./cli) and set ADMINGATE_CLI_BINARY to it.`)
  return sum
}

async function download(url, sum, file) {
  console.error(`admingate: downloading ${url}`)
  let data
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(600_000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    data = Buffer.from(await res.arrayBuffer())
  } catch (e) {
    throw new CliError(`cannot download ${url}: ${e.cause?.message || e.message}\n${OFFLINE}`)
  }
  // Checked before it touches the disk: an unverified download never exists as a file.
  const actual = sha256(data)
  if (actual !== sum) throw new CliError(`checksum mismatch for ${url}, download discarded.
  expected ${sum}
  got      ${actual}
Run the command again; if it keeps failing, a proxy or mirror is altering the file.`)

  const tmp = `${file}.${randomUUID()}.tmp` // parallel first runs each write their own file; the rename is atomic
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(tmp, data, { mode: 0o755 })
    renameSync(tmp, file)
  } catch (e) {
    rmSync(tmp, { force: true })
    // Windows cannot replace a binary that a parallel run is already executing; that one is checked below.
    if (!existsSync(file)) throw new CliError(`cannot write ${file}: ${e.message}\nMake the directory writable, or set ADMINGATE_CLI_BINARY to a local binary.`)
  }
}

async function binary() {
  const local = process.env.ADMINGATE_CLI_BINARY
  if (local) {
    if (!existsSync(local)) throw new CliError(`ADMINGATE_CLI_BINARY=${local} does not exist`)
    return local
  }
  const os = { linux: 'linux', darwin: 'darwin', win32: 'windows' }[process.platform]
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch]
  if (!os || !arch) throw new CliError(`no prebuilt binary for ${process.platform}-${process.arch}.
Build it from source (go build ./cli) and set ADMINGATE_CLI_BINARY to it.`)

  const { version } = JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8'))
  const asset = `admingate_${version}_${os}_${arch}${os === 'windows' ? '.exe' : ''}`
  const sum = expectedSum(asset)
  const file = join(cacheRoot(), 'admingate', asset)
  if (!existsSync(file)) {
    const base = process.env.ADMINGATE_CLI_BASE_URL || 'https://github.com/admingate/admingate/releases/download'
    await download(`${base.replace(/\/+$/, '')}/v${version}/${asset}`, sum, file)
  }
  if (sha256(readFileSync(file)) !== sum) {
    rmSync(file, { force: true })
    throw new CliError(`${file} does not match its checksum: deleted, not executed.\nRun the command again to download a fresh copy.`)
  }
  return file
}

function run(file) {
  const child = spawn(file, process.argv.slice(2), { stdio: 'inherit' })
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
  for (const s of signals) process.on(s, () => child.kill(s))
  child.on('error', (e) => {
    console.error(`admingate: cannot run ${file}: ${e.message}`)
    process.exit(1)
  })
  child.on('exit', (code, signal) => {
    if (!signal) process.exit(code)
    for (const s of signals) process.removeAllListeners(s)
    process.kill(process.pid, signal) // die the same way, so the caller sees the signal
  })
}

try {
  run(await binary())
} catch (e) {
  console.error(`admingate: ${e instanceof CliError ? e.message : e.stack}`)
  process.exit(1)
}
