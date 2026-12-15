import { defineConfig } from 'vite'
import pkg from '../../packages/admingate/package.json' with { type: 'json' }

const src = (p: string) => decodeURIComponent(new URL(p, import.meta.url).pathname)

// `vite build` = the site (dist/site); `vite build --mode lib` = start() with React/Chakra bundled,
// written into the npm package as `admingate/portal` (packages/admingate/dist/portal.js).
export default defineConfig(({ mode }) => ({
  resolve: {
    alias: {
      // The first match wins and `admingate` also matches `admingate/*`: keep it last.
      'admingate/chakra': src('../../packages/admingate/src/chakra.ts'),
      admingate: src('../../packages/admingate/src/index.ts'),
    },
  },
  publicDir: mode === 'lib' ? false : 'public',
  define: mode === 'lib' ? { 'process.env.NODE_ENV': '"production"' } : {},
  build: {
    rolldownOptions: {
      onLog: (level, log, next) => void (log.code !== 'MODULE_LEVEL_DIRECTIVE' && next(level, log)),
    },
    ...(mode === 'lib'
      ? { outDir: '../../packages/admingate/dist', emptyOutDir: false, minify: true, lib: { entry: 'src/start.tsx', formats: ['es' as const], fileName: 'portal' } }
      : { outDir: 'dist/site' }),
    chunkSizeWarningLimit: 1200, // React + Chakra in one file is expected
  },
  plugins: [
    {
      name: 'admingate-portal-json',
      apply: 'build' as const,
      generateBundle() {
        if (mode === 'lib') return
        const source = JSON.stringify({ name: 'admingate-portal', version: pkg.version, protocols: [1] })
        this.emitFile({ type: 'asset', fileName: 'admingate-portal.json', source })
      },
    },
  ],
  // Dev only: the mock API (dev/mock.ts) stands in for the server, the sub-app files and the sub-app backend.
  server: {
    proxy: {
      '/api': { target: 'http://localhost:18180', rewrite: (p: string) => p.replace(/^\/api/, '') },
      '/apps': 'http://localhost:18180',
      '/demo-api': 'http://localhost:18180',
    },
  },
}))
