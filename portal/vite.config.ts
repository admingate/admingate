import { defineConfig } from 'vite'

// `bun dev` works on the shell against a running AdminGate (ADMINGATE, default http://localhost:8000).
const target = process.env.ADMINGATE ?? 'http://localhost:8000'

export default defineConfig({
  build: {
    outDir: '../server/web/dist', // embedded into the server
    emptyOutDir: true,
    rolldownOptions: { onLog: (level, log, next) => void (log.code !== 'MODULE_LEVEL_DIRECTIVE' && next(level, log)) },
    chunkSizeWarningLimit: 1200, // React and Chakra in one file
  },
  server: { proxy: { '^/(api|app)/': { target, changeOrigin: true, headers: { origin: target }, ws: true } } },
})
