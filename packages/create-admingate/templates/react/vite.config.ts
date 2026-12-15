import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// AdminGate sub-app build (protocol 1): one ES module entry `index.js` whose default export is the app,
// chunks and CSS loaded by relative paths, and a manifest that `admingate publish` reads.
// index.html is only used by `bun run dev` (standalone mode).
export default defineConfig({
  base: './',
  plugins: [react()], // Fast Refresh in `bun run dev`
  build: {
    manifest: true,
    // Sub-apps bundle their own framework by design (shared dependencies are a 1.x optimization), so
    // Vite's default 500 kB chunk warning is noise here.
    chunkSizeWarningLimit: 1024,
    rollupOptions: {
      input: 'src/app.ts',
      preserveEntrySignatures: 'exports-only',
      output: { entryFileNames: 'index.js' },
      // Chakra and react-router ship "use client" directives, meaningless in a browser bundle.
      onwarn: (w, warn) => w.code !== 'MODULE_LEVEL_DIRECTIVE' && warn(w),
    },
  },
})
