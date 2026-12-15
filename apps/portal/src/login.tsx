import { Alert, Box, Button, Center, Field, Image, Input, Stack, Text } from '@chakra-ui/react'
import { HubError, type PortalConfig } from '@admingate/shell'
import { useState, type FormEvent } from 'react'
import { errorText } from './hub'
import type { T } from './i18n'

export function loginError(t: T, e: unknown): string {
  if (e instanceof HubError && e.status === 401) return t('login.invalid')
  if (e instanceof HubError && e.status === 423) return t('login.locked')
  if (e instanceof HubError && e.status === 429) return t('login.rateLimited')
  return errorText(t, e)
}

export function Login({ config, t, onLogin }: { config: PortalConfig; t: T; onLogin(username: string, password: string): Promise<void> }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onLogin(username.trim(), password)
    } catch (x) {
      setError(loginError(t, x))
      setBusy(false)
    }
  }
  return (
    <Center minH="100vh" bg="bg.muted" p="4">
      <Box as="form" onSubmit={submit} w="full" maxW="360px" bg="bg" borderWidth="1px" borderRadius="xl" p="8" shadow="sm">
        <Stack gap="5">
          <Stack gap="3" align="center" mb="2">
            {config.logo && <Image src={config.logo} alt="" boxSize="10" />}
            <Text textStyle="xl" fontWeight="semibold">
              {config.title ?? 'AdminGate'}
            </Text>
            <Text textStyle="sm" color="fg.muted">
              {t('login.subtitle')}
            </Text>
          </Stack>
          {error && (
            <Alert.Root status="error" size="sm">
              <Alert.Indicator />
              <Alert.Title>{error}</Alert.Title>
            </Alert.Root>
          )}
          <Field.Root required>
            <Field.Label>{t('username')}</Field.Label>
            <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus />
          </Field.Root>
          <Field.Root required>
            <Field.Label>{t('password')}</Field.Label>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
          </Field.Root>
          <Button type="submit" loading={busy} w="full">
            {t('login.submit')}
          </Button>
        </Stack>
      </Box>
    </Center>
  )
}
