import { defineApp } from 'admingate'
import { reactMount } from 'admingate/react'
import config from '../admingate.config'
import App from './App.tsx' // explicit extension: app.ts and App.tsx differ only in case

// The build entry (dist/index.js): its default export is what the portal mounts.
export default defineApp({ ...config.app, ...reactMount(App) })
