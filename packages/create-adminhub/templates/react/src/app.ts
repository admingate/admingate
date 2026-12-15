import { defineApp } from '@adminhub/shell'
import { reactMount } from '@adminhub/shell-react'
import config from '../adminhub.config'
import App from './App.tsx' // explicit extension: app.ts and App.tsx differ only in case

// The build entry (dist/index.js): its default export is what the portal mounts.
export default defineApp({ ...config.app, ...reactMount(App) })
