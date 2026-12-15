// Sets the version of every published npm package, and the versions they refer to each other by.
// Usage: bun scripts/set-version.ts 1.2.3   (a leading "v" is dropped; used by .github/workflows/release.yml)
//   - "version" of each package below
//   - admingate optionalDependencies (platform binaries): exact version
//   - @admingate/* peer ranges written as ^x.y.z, and the create-admingate templates' @admingate/* deps: ^version
//   ("workspace:*" ranges are left alone: bun publish replaces them with the real version.)
const version = (process.argv[2] ?? '').replace(/^v/, '')
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('usage: bun scripts/set-version.ts <semver>')
  process.exit(1)
}
const root = new URL('../', import.meta.url).pathname
const packages = ['packages/shell', 'packages/shell-react', 'packages/chakra-theme', 'packages/cli', 'packages/create-admingate', 'apps/portal']
const templates = ['packages/create-admingate/templates/react', 'packages/create-admingate/templates/vanilla']

type Deps = Record<string, string> | undefined
// Our packages: the @admingate scope plus the unscoped CLI package `admingate`.
const ours = (name: string) => name.startsWith('@admingate/') || name === 'admingate'
const caret = (deps: Deps, onlyCaret: boolean) => {
  for (const name of Object.keys(deps ?? {})) {
    if (ours(name) && (!onlyCaret || deps![name].startsWith('^'))) deps![name] = `^${version}`
  }
}

for (const dir of [...packages, ...templates]) {
  const file = `${root}${dir}/package.json`
  const text = await Bun.file(file).text()
  const pkg = JSON.parse(text)
  if (packages.includes(dir)) {
    pkg.version = version
    caret(pkg.peerDependencies, true)
    for (const name of Object.keys(pkg.optionalDependencies ?? {})) {
      if (name.startsWith('@admingate/cli-')) pkg.optionalDependencies[name] = version
    }
  } else {
    caret(pkg.dependencies, false)
    caret(pkg.devDependencies, false)
  }
  const indent = text.match(/^\{\n( +)/)?.[1] ?? '  '
  await Bun.write(file, JSON.stringify(pkg, null, indent) + '\n')
  if (packages.includes(dir)) console.log(`${pkg.name}@${pkg.version}`)
}
