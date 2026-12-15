// Cross-compiles the Go CLI into platforms/<os>-<arch>/ as npm packages
// @admingate/cli-<os>-<arch> (os/cpu fields let npm/bun install only the matching one).
// Usage: bun build-platforms.ts [darwin-arm64 ...]   (default: all six)
import { $ } from 'bun'

const pkg = await Bun.file(new URL('package.json', import.meta.url)).json()
const repo = new URL('../../', import.meta.url).pathname
const only = process.argv.slice(2)

for (const goos of ['darwin', 'linux', 'windows']) {
  for (const goarch of ['amd64', 'arm64']) {
    const cpu = goarch === 'amd64' ? 'x64' : goarch
    const name = `${goos}-${cpu}`
    if (only.length && !only.includes(name)) continue
    const dir = new URL(`platforms/${name}/`, import.meta.url).pathname
    const exe = goos === 'windows' ? 'admingate.exe' : 'admingate'
    await $`rm -rf ${dir}`
    await $`go build -trimpath -ldflags=${`-s -w -X main.version=${pkg.version}`} -o ${dir}bin/${exe} ./cli`
      .cwd(repo)
      .env({ ...process.env, GOOS: goos, GOARCH: goarch, CGO_ENABLED: '0' })
    await Bun.write(`${dir}package.json`, JSON.stringify({
      name: `@admingate/cli-${name}`,
      version: pkg.version,
      description: `AdminGate CLI binary for ${name}`,
      license: pkg.license,
      os: [goos === 'windows' ? 'win32' : goos],
      cpu: [cpu],
      files: ['bin'],
    }, null, 2) + '\n')
    console.log(`built platforms/${name}`)
  }
}
