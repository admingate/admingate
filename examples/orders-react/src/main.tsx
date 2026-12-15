// Dev only (`bun run dev`): runs this app inside a local portal frame, logged in against VITE_ADMINHUB_SERVER.
import { runStandalone } from '@adminhub/shell/standalone'
import app from './app'

runStandalone(app)
