import { ChakraProvider } from '@chakra-ui/react'
import { createRoot } from 'react-dom/client'
import { locale } from './i18n'
import { Shell } from './shell'
import { system } from './theme'

if (window.top !== window) {
  // The frontend in the iframe led to an address of the shell (the sign-in page, "/"): show it in the whole window.
  window.top!.location.replace(location.href)
} else {
  document.documentElement.lang = locale
  createRoot(document.getElementById('root')!).render(
    <ChakraProvider value={system}>
      <Shell title={document.title} />
    </ChakraProvider>,
  )
}
