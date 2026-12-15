import { createSystem, defaultConfig, defineConfig, mergeConfigs, type SystemConfig } from '@chakra-ui/react'

// Brand colour follows the portal's runtime config through the --adminhub-primary CSS variable.
// Refined (full brand palette, semantic tokens) on feat/shell-portal.
export const adminhubConfig = defineConfig({
  theme: {
    tokens: {
      colors: { brand: { 500: { value: 'var(--adminhub-primary, #2563eb)' } } },
    },
  },
})

export function createAdminhubSystem(...overrides: SystemConfig[]) {
  return createSystem(defaultConfig, mergeConfigs(adminhubConfig, ...overrides))
}

export const system = createAdminhubSystem()
