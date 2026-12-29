import { createSystem, defaultConfig, defineConfig } from '@chakra-ui/react'
import { dialogAnatomy, drawerAnatomy } from '@chakra-ui/react/anatomy'

// One ink blue for the shell itself; the colours belong to the systems (see Mark).
const INK = '#1e3a6e'
const MIX: Record<string, string> = {
  50: 'white 94%', 100: 'white 88%', 200: 'white 74%', 300: 'white 54%', 400: 'white 28%',
  600: 'black 14%', 700: 'black 28%', 800: 'black 44%', 900: 'black 58%', 950: 'black 70%',
}
const brand: Record<string, { value: string }> = { 500: { value: INK } }
for (const [k, m] of Object.entries(MIX)) brand[k] = { value: `color-mix(in srgb, ${INK}, ${m})` }

const FONT = "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif"

// What a finger has to hit is 44 px high on a phone, and text typed there is 16 px, below which iOS zooms in.
const touch = (h: string) => ({ h: { base: '11', md: h }, minW: { base: '11', md: h } })
// In 200 ms, out 150.
const pace = {
  _open: { animationDuration: 'moderate', animationTimingFunction: 'ease-out' },
  _closed: { animationDuration: 'fast', animationTimingFunction: 'ease-in' },
}

export const system = createSystem(
  defaultConfig,
  defineConfig({
    globalCss: {
      html: { colorPalette: 'brand' },
      body: { bg: 'bg', color: 'fg', fontSize: '15px', fontVariantNumeric: 'tabular-nums' },
      'button, a': { WebkitTapHighlightColor: 'transparent' },
      'button:active, a:active': { '@media (hover: none)': { opacity: 0.6 } }, // instead of the highlight
      'button, a, svg': { _motionReduce: { transition: 'none !important' } },
      '[data-part=content], [data-part=backdrop]': { _motionReduce: { animationDuration: '1ms !important' } },
      '::selection': { bg: 'brand.200' },
      // What is under something open must stand still. Nothing there gets the wheel or a finger: a backdrop takes them,
      // and for a menu, which has none, a clear sheet over the page. (A frame would not even tell us it was clicked.)
      '[data-part=backdrop]': { pointerEvents: 'auto' },
      'body:has([data-scope=menu][data-part=content][data-state=open])::after': { content: '""', position: 'fixed', inset: 0, zIndex: 900 },
    },
    theme: {
      tokens: { colors: { brand }, fonts: { body: { value: FONT }, heading: { value: FONT } } },
      recipes: {
        button: { variants: { size: { sm: touch('9'), md: touch('10') } } },
        input: { variants: { size: { md: { textStyle: { base: 'md', md: 'sm' }, '--input-height': { base: 'sizes.11', md: 'sizes.10' } } } } },
      },
      slotRecipes: {
        dialog: { slots: dialogAnatomy.keys(), base: { backdrop: pace, content: pace } },
        drawer: { slots: drawerAnatomy.keys(), base: { backdrop: pace, content: pace } },
      },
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
