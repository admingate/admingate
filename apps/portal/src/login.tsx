import { Alert, Box, Button, Center, Checkbox, Field, Flex, Heading, HStack, IconButton, Image, Input, InputGroup, Stack, Text } from '@chakra-ui/react'
import { HubError, type PortalConfig } from 'admingate'
import { useState, type FormEvent } from 'react'
import { errorText, Icon } from './hub'
import type { T } from './i18n'
import { remember, rememberedUsername } from './remember'

export function loginError(t: T, e: unknown): string {
  if (e instanceof HubError && e.status === 401) return t('login.invalid')
  if (e instanceof HubError && e.status === 423) return t('login.locked')
  if (e instanceof HubError && e.status === 429) return t('login.rateLimited')
  return errorText(t, e)
}

/** One opened gate behind another, in shades of the brand colour, so it follows `primaryColor`. */
function Gates() {
  const shade = (n: number) => `var(--chakra-colors-brand-${n})`
  const gate = (half: number, top: number, fill: string) => (
    <path key={half} d={`M${400 - half} 1000V${top + half}a${half} ${half} 0 0 1 ${half * 2} 0V1000Z`} fill={fill} />
  )
  return (
    <svg viewBox="0 0 800 1000" width="100%" height="100%" preserveAspectRatio="xMidYMax slice" aria-hidden="true" style={{ position: 'absolute', inset: 0 }}>
      {gate(340, 130, shade(600))}
      {gate(262, 260, shade(500))}
      {gate(188, 390, shade(400))}
      {gate(120, 520, shade(200))}
      {gate(60, 650, shade(50))}
    </svg>
  )
}

export function Login({ config, t, onLogin }: { config: PortalConfig; t: T; onLogin(username: string, password: string): Promise<void> }) {
  const [username, setUsername] = useState(rememberedUsername)
  const [password, setPassword] = useState('')
  const [keep, setKeep] = useState(!!username)
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const name = username.trim()
      await onLogin(name, password)
      void remember(keep, name, password)
    } catch (x) {
      setError(loginError(t, x))
      setBusy(false)
    }
  }
  return (
    <Flex minH="100vh" bg="bg">
      <Box flex="1" position="relative" overflow="hidden" bg="brand.700" hideBelow="md">
        <Gates />
      </Box>
      <Center flex="1" px="6" py="10">
        <Box as="form" onSubmit={submit} w="full" maxW="360px">
          <Stack gap="6">
            <HStack gap="3" mb="6">
              {config.logo && <Image src={config.logo} alt="" boxSize="9" />}
              <Text textStyle="lg" fontWeight="semibold">
                {config.title ?? 'AdminGate'}
              </Text>
            </HStack>
            <Stack gap="1.5">
              <Heading as="h1" textStyle="3xl" fontWeight="semibold">
                {t('login.title')}
              </Heading>
              <Text color="fg.muted">{t('login.subtitle')}</Text>
            </Stack>
            {error && (
              <Alert.Root status="error" size="sm">
                <Alert.Indicator />
                <Alert.Title>{error}</Alert.Title>
              </Alert.Root>
            )}
            <Field.Root required>
              <Field.Label>{t('username')}</Field.Label>
              <Input size="lg" name="username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus={!username} />
            </Field.Root>
            <Field.Root required>
              <Field.Label>{t('password')}</Field.Label>
              <InputGroup
                endElementProps={{ px: '1' }}
                endElement={
                  <IconButton type="button" size="sm" variant="ghost" colorPalette="gray" color="fg.muted" aria-pressed={shown} aria-label={t('login.showPassword')} title={t('login.showPassword')} onClick={() => setShown(!shown)}>
                    <Icon name={shown ? 'eye-off' : 'eye'} size={18} />
                  </IconButton>
                }
              >
                <Input size="lg" pe="12" name="password" type={shown ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus={!!username} />
              </InputGroup>
            </Field.Root>
            <Checkbox.Root checked={keep} onCheckedChange={(e) => setKeep(!!e.checked)} alignSelf="flex-start">
              <Checkbox.HiddenInput />
              <Checkbox.Control />
              <Checkbox.Label fontWeight="normal">{t('login.remember')}</Checkbox.Label>
            </Checkbox.Root>
            <Button type="submit" size="lg" loading={busy} w="full">
              {t('login.submit')}
            </Button>
            <Text textStyle="sm" color="fg.muted">
              {t('login.forgot')}
            </Text>
          </Stack>
        </Box>
      </Center>
    </Flex>
  )
}
