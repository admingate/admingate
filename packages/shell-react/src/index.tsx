import { createContext, useContext, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { AppContext, AppDefinition } from '@admingate/shell'

// rev changes on every `profile` event, so every useShell() consumer re-renders with the new permissions.
const Shell = createContext<{ ctx: AppContext; rev: number } | null>(null)

export function ShellProvider({ ctx, children }: { ctx: AppContext; children?: ReactNode }) {
  const [rev, setRev] = useState(0)
  useEffect(() => ctx.on('profile', () => setRev((n) => n + 1)), [ctx])
  return <Shell.Provider value={{ ctx, rev }}>{children}</Shell.Provider>
}

/** mount/unmount for defineApp: one React root per container element. */
export function reactMount(App: ComponentType): Pick<AppDefinition, 'mount' | 'unmount'> {
  const roots = new WeakMap<HTMLElement, Root>()
  return {
    mount(el, ctx) {
      roots.get(el)?.unmount()
      const root = createRoot(el)
      roots.set(el, root)
      root.render(
        <ShellProvider ctx={ctx}>
          <App />
        </ShellProvider>,
      )
    },
    unmount(el) {
      roots.get(el)?.unmount()
      roots.delete(el)
    },
  }
}

export function useShell(): AppContext {
  const v = useContext(Shell)
  if (!v) throw new Error('admingate: useShell() used outside reactMount/ShellProvider')
  return v.ctx
}

export function usePermission(perm: string): boolean {
  return useShell().can(perm)
}

export function Can({ perm, fallback = null, children }: { perm: string; fallback?: ReactNode; children?: ReactNode }) {
  return <>{usePermission(perm) ? children : fallback}</>
}
