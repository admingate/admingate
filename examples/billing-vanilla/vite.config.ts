import { defineConfig } from 'vite'

// AdminGate sub-app build (protocol 1): one ES module entry `index.js` whose default export is the app,
// chunks and CSS loaded by relative paths, and a manifest that `admingate publish` reads.
// index.html is only used by `bun run dev` (standalone mode).
export default defineConfig({
  base: './',
  build: {
    manifest: true,
    rollupOptions: {
      input: 'src/app.ts',
      preserveEntrySignatures: 'exports-only',
      output: { entryFileNames: 'index.js' },
    },
  },
})
