import { createSystem, defaultConfig, defineConfig, mergeConfigs, type SystemConfig } from '@chakra-ui/react'

// The brand colour follows the portal's runtime config through the --admingate-primary CSS variable
// (set on document.documentElement), so every shade below changes with it at runtime.
const PRIMARY = 'var(--admingate-primary, #2563eb)'

// 50–400 mix the primary with white, 600–950 with black; 500 is the primary itself.
const MIX: Record<string, string> = {
  50: 'white 92%', 100: 'white 84%', 200: 'white 68%', 300: 'white 48%', 400: 'white 24%',
  600: 'black 14%', 700: 'black 28%', 800: 'black 44%', 900: 'black 58%', 950: 'black 70%',
}
const brand: Record<string, { value: string }> = { 500: { value: PRIMARY } }
for (const [k, m] of Object.entries(MIX)) brand[k] = { value: `color-mix(in srgb, ${PRIMARY}, ${m})` }

const pair = (light: number, dark: number) => ({ value: { _light: `{colors.brand.${light}}`, _dark: `{colors.brand.${dark}}` } })

/** Adds the `brand` palette (`colorPalette="brand"`) and makes it the default palette. */
export const admingateConfig = defineConfig({
  globalCss: { html: { colorPalette: 'brand' } },
  theme: {
    tokens: { colors: { brand } },
    semanticTokens: {
      colors: {
        brand: {
          solid: pair(500, 500),
          contrast: { value: 'white' },
          fg: pair(700, 300),
          muted: pair(200, 800),
          subtle: pair(100, 900),
          emphasized: pair(300, 700),
          focusRing: pair(500, 500),
          border: pair(500, 400),
        },
      },
    },
  },
})

/** For a Chakra app rendered inside a shadow root (the portal): variables, preflight and globals live on `:host`.
 *  Also needs an emotion cache whose `container` is the shadow root, and an EnvironmentProvider returning it. */
export const shadowRootConfig = defineConfig({
  cssVarsRoot: ':host',
  conditions: { light: ':host &, .light &' },
  preflight: { scope: ':host' },
  globalCss: { ':host': { ...defaultConfig.globalCss?.html, colorPalette: 'brand' }, th: { whiteSpace: 'nowrap' } },
})

export function createAdmingateSystem(...overrides: SystemConfig[]) {
  return createSystem(defaultConfig, mergeConfigs(admingateConfig, ...overrides))
}

export const system = createAdmingateSystem()
