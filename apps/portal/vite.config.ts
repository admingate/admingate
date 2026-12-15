import { defineConfig } from 'vite'
import pkg from './package.json' with { type: 'json' }

const src = (p: string) => decodeURIComponent(new URL(p, import.meta.url).pathname)

// `vite build` = the site (dist/site); `vite build --mode lib` = start() with React/Chakra bundled (dist/lib).
export default defineConfig(({ mode }) => ({
  resolve: {
    alias: {
      '@adminhub/shell': src('../../packages/shell/src/index.ts'),
      '@adminhub/chakra-theme': src('../../packages/chakra-theme/src/index.ts'),
      // runStandalone (unused here, tree-shaken) imports the portal itself.
      '@adminhub/portal': src('src/start.tsx'),
    },
  },
  publicDir: mode === 'lib' ? false : 'public',
  define: mode === 'lib' ? { 'process.env.NODE_ENV': '"production"' } : {},
  build: {
    rolldownOptions: {
      onLog: (level, log, next) => void (log.code !== 'MODULE_LEVEL_DIRECTIVE' && next(level, log)),
    },
    ...(mode === 'lib'
      ? { outDir: 'dist/lib', minify: true, lib: { entry: 'src/start.tsx', formats: ['es' as const], fileName: 'index' } }
      : { outDir: 'dist/site' }),
    chunkSizeWarningLimit: 1200, // React + Chakra in one file is expected
  },
  plugins: [
    {
      name: 'adminhub-portal-json',
      apply: 'build' as const,
      generateBundle() {
        if (mode === 'lib') return
        const source = JSON.stringify({ name: 'adminhub-portal', version: pkg.version, protocols: [1] })
        this.emitFile({ type: 'asset', fileName: 'adminhub-portal.json', source })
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
