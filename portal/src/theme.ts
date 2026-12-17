import { createSystem, defaultConfig, defineConfig } from '@chakra-ui/react'

// One ink blue for the shell itself; the colours belong to the systems (see Mark).
const INK = '#1e3a6e'
const MIX: Record<string, string> = {
  50: 'white 94%', 100: 'white 88%', 200: 'white 74%', 300: 'white 54%', 400: 'white 28%',
  600: 'black 14%', 700: 'black 28%', 800: 'black 44%', 900: 'black 58%', 950: 'black 70%',
}
const brand: Record<string, { value: string }> = { 500: { value: INK } }
for (const [k, m] of Object.entries(MIX)) brand[k] = { value: `color-mix(in srgb, ${INK}, ${m})` }

const FONT = "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif"

export const system = createSystem(
  defaultConfig,
  defineConfig({
    globalCss: {
      html: { colorPalette: 'brand' },
      body: { bg: 'white', color: 'fg', fontSize: '15px' },
      'button, a': { WebkitTapHighlightColor: 'transparent' },
      '::selection': { bg: 'brand.200' },
      // What is under something open must stand still. Nothing there gets the wheel or a finger: a backdrop takes them,
      // and for a menu, which has none, a clear sheet over the page. (A frame would not even tell us it was clicked.)
      '[data-part=backdrop]': { pointerEvents: 'auto' },
      'body:has([data-scope=menu][data-part=content][data-state=open])::after': { content: '""', position: 'fixed', inset: 0, zIndex: 900 },
    },
    theme: {
      tokens: { colors: { brand }, fonts: { body: { value: FONT }, heading: { value: FONT } } },
      semanticTokens: {
        colors: {
          brand: {
            solid: { value: '{colors.brand.500}' }, contrast: { value: 'white' }, fg: { value: '{colors.brand.600}' },
            subtle: { value: '{colors.brand.100}' }, muted: { value: '{colors.brand.200}' }, emphasized: { value: '{colors.brand.300}' },
            focusRing: { value: '{colors.brand.400}' }, border: { value: '{colors.brand.300}' },
          },
        },
      },
    },
  }),
)
