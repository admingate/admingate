// What runStandalone needs from @admingate/portal. Mapped in tsconfig.json so tsc never reads the real
// package (it depends on this one: a cycle that would make tsc treat dist/*.d.ts as inputs).
import type { StartOptions } from './types'
export function start(opts: StartOptions): Promise<void>
