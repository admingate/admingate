// Sets the version of both npm packages (admingate, create-admingate) and the `admingate` range in the
// create-admingate templates. The portal takes its version from packages/admingate/package.json.
// Usage: bun scripts/set-version.ts 1.2.3   (a leading "v" is dropped; used by .github/workflows/release.yml)
const version = (process.argv[2] ?? '').replace(/^v/, '')
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error('usage: bun scripts/set-version.ts <semver>')
  process.exit(1)
}

// Edits the text instead of re-serializing it, so the files keep their formatting.
async function replace(path: string, pattern: RegExp, value: string) {
  const file = new URL(`../packages/${path}/package.json`, import.meta.url).pathname
  const text = await Bun.file(file).text()
  if (!pattern.test(text)) throw new Error(`${file}: ${pattern} not found`)
  await Bun.write(file, text.replace(pattern, value))
  console.log(`${path}: ${value.trim()}`)
}

for (const dir of ['admingate', 'create-admingate']) await replace(dir, /^  "version": ".*"/m, `  "version": "${version}"`)
for (const t of ['react', 'vanilla']) await replace(`create-admingate/templates/${t}`, /"admingate": ".*"/, `"admingate": "^${version}"`)
