import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// An installed package at version 9.9.9 with a shell script as the "binary", served by a local "release".
const tmp = mkdtempSync(join(tmpdir(), 'admingate-cli-'))
const os = process.platform
const asset = `admingate_9.9.9_${os}_${process.arch === 'x64' ? 'amd64' : 'arm64'}`
const good = '#!/bin/sh\n[ "$1" = wait ] && { echo ready; exec sleep 30; }\necho "ran $*"\nexit 7\n'
const evil = '#!/bin/sh\necho EVIL\n'
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

let served: string | undefined = good
let requests: string[] = []
const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch(req) {
    requests.push(new URL(req.url).pathname)
    return served === undefined ? new Response('', { status: 404 }) : new Response(served)
  },
})
afterAll(() => {
  server.stop(true)
  rmSync(tmp, { recursive: true, force: true })
})

const pkg = join(tmp, 'pkg')
const home = join(tmp, 'home')
const cache = os === 'darwin' ? join(home, 'Library/Caches/admingate') : join(home, 'admingate')
const cached = join(cache, asset)

beforeEach(() => {
  for (const d of [pkg, home]) {
    rmSync(d, { recursive: true, force: true })
    mkdirSync(d)
  }
  cpSync(join(import.meta.dir, '../cli.js'), join(pkg, 'cli.js'))
  writeFileSync(join(pkg, 'package.json'), '{"version":"9.9.9","type":"module"}')
  writeFileSync(join(pkg, 'SHA256SUMS'), `${sha('x')}  ${asset}.other\n${sha(good)}  ${asset}\n`)
  served = good
  requests = []
})

for (const runtime of ['node', process.execPath]) {
  describe(runtime === 'node' ? 'node' : 'bun', () => {
    const spawn = (args: string[], env: Record<string, string> = {}) =>
      Bun.spawn([runtime, join(pkg, 'cli.js'), ...args], {
        env: { PATH: process.env.PATH, HOME: home, XDG_CACHE_HOME: home, ADMINGATE_CLI_BASE_URL: `${server.url}mirror/`, ...env },
        stdout: 'pipe',
        stderr: 'pipe',
      })
    const run = async (args: string[], env?: Record<string, string>) => {
      const p = spawn(args, env)
      const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
      return { out, err, code }
    }

    test('first run downloads, later runs use the cache; arguments and exit code pass through', async () => {
      expect(await run(['publish', '--env', 'x'])).toMatchObject({ out: 'ran publish --env x\n', code: 7 })
      expect(requests).toEqual([`/mirror/v9.9.9/${asset}`])
      expect(readdirSync(cache)).toEqual([asset])
      served = undefined
      expect(await run(['versions'])).toMatchObject({ out: 'ran versions\n', err: '', code: 7 })
      expect(requests).toHaveLength(1)
    })

    test('a download with the wrong checksum is discarded and not run', async () => {
      served = evil
      const r = await run([])
      expect(r).toMatchObject({ out: '', code: 1 })
      expect(r.err).toContain('checksum mismatch')
      expect(existsSync(cache)).toBe(false)
    })

    test('a cached binary that was changed is deleted and not run; the next run downloads again', async () => {
      await run([])
      writeFileSync(cached, evil)
      const r = await run([])
      expect(r).toMatchObject({ out: '', code: 1 })
      expect(r.err).toContain('does not match its checksum')
      expect(existsSync(cached)).toBe(false)
      expect((await run([])).code).toBe(7)
    })

    test('no checksum table, or none for this version: refuses, even with a cached binary', async () => {
      await run([])
      requests = []
      writeFileSync(join(pkg, 'SHA256SUMS'), `${sha(good)}  ${asset.replace('9.9.9', '9.9.8')}\n`)
      expect(await run([])).toMatchObject({ out: '', code: 1 })
      rmSync(join(pkg, 'SHA256SUMS'))
      const r = await run([])
      expect(r).toMatchObject({ out: '', code: 1 })
      expect(r.err).toContain('no checksum for')
      expect(requests).toEqual([])
    })

    test('download failure says what to do', async () => {
      served = undefined
      const r = await run([])
      expect(r.code).toBe(1)
      expect(r.err).toMatch(/HTTP 404[^]*ADMINGATE_CLI_BINARY/)
    })

    test('parallel first runs all succeed and leave one intact file', async () => {
      const codes = await Promise.all(Array.from({ length: 8 }, async () => (await run([])).code))
      expect(codes).toEqual(Array(8).fill(7))
      expect(readdirSync(cache)).toEqual([asset])
      expect(readFileSync(cached, 'utf8')).toBe(good)
    })

    test('ADMINGATE_CLI_BINARY runs a local binary without download', async () => {
      const local = join(home, 'local')
      writeFileSync(local, good, { mode: 0o755 })
      rmSync(join(pkg, 'SHA256SUMS'))
      expect(await run(['a'], { ADMINGATE_CLI_BINARY: local })).toMatchObject({ out: 'ran a\n', code: 7 })
      expect((await run([], { ADMINGATE_CLI_BINARY: `${local}-missing` })).code).toBe(1)
      expect(requests).toEqual([])
    })

    test('a signal reaches the binary and ends the wrapper the same way', async () => {
      const p = spawn(['wait'])
      for await (const chunk of p.stdout) if (new TextDecoder().decode(chunk).includes('ready')) break
      p.kill('SIGTERM')
      await p.exited
      expect(p.signalCode).toBe('SIGTERM')
    })
  })
}
