// Dev only (`bun run dev`): runs this app inside a local portal frame, logged in against VITE_ADMINGATE_SERVER.
import { runStandalone } from '@admingate/shell/standalone'
import app from './app'

runStandalone(app)
