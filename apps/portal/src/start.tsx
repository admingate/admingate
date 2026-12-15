import createCache from '@emotion/cache'
import { CacheProvider } from '@emotion/react'
import { ChakraProvider, EnvironmentProvider } from '@chakra-ui/react'
import { createAdmingateSystem, shadowRootConfig } from '@admingate/chakra-theme'
import { createSession, type StartOptions } from '@admingate/shell'
import { createRoot } from 'react-dom/client'
import { Root } from './App'
import { patchHistory } from './hub'
import { createT, pickLocale } from './i18n'

const system = createAdmingateSystem(shadowRootConfig)

/** Mounts the portal: a `#admingate` shadow host inside `container`; sub-apps mount in light-DOM children of the host. */
export async function start({ container, config = {}, localApp }: StartOptions): Promise<void> {
  const server = (config.server || '/api').replace(/\/+$/, '')
  if (config.primaryColor) document.documentElement.style.setProperty('--admingate-primary', config.primaryColor)
  if (config.title) document.title = config.title
  const locale = pickLocale(config.locale)
  document.documentElement.lang ||= locale

  const host = document.createElement('div')
  host.id = 'admingate'
  container.append(host)
  const shadow = host.attachShadow({ mode: 'open' })
  const mountPoint = document.createElement('div')
  shadow.append(mountPoint)
  const cache = createCache({ key: 'admingate', container: shadow })

  // Standalone against another origin uses dev-login (§3): the refresh token cannot ride a same-site cookie.
  const devLogin = !!localApp && new URL(server, location.href).origin !== location.origin
  patchHistory()
  createRoot(mountPoint).render(
    <EnvironmentProvider value={() => shadow}>
      <CacheProvider value={cache}>
        <ChakraProvider value={system}>
          <Root session={createSession({ server, devLogin })} config={{ ...config, server }} t={createT(locale, config.messages)} locale={locale} host={host} localApp={localApp} />
        </ChakraProvider>
      </CacheProvider>
    </EnvironmentProvider>,
  )
}
