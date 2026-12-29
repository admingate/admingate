import { Alert, Box, Button, Center, Checkbox, Field, Flex, Heading, Image, Input, Stack, Text } from '@chakra-ui/react'
import { useState, type FormEvent } from 'react'
import { errorText, otherLanguage, switchLanguage, t } from './i18n'
import { remember, rememberedUsername } from './remember'
import { PasswordInput } from './ui'

/** One opened gate behind another, in shades of the ink. */
function Gates() {
  const gate = (half: number, top: number, shade: number) => (
    <path key={half} d={`M${400 - half} 1000V${top + half}a${half} ${half} 0 0 1 ${half * 2} 0V1000Z`} fill={`var(--chakra-colors-brand-${shade})`} />
  )
  return (
    <svg viewBox="0 0 800 1000" width="100%" height="100%" preserveAspectRatio="xMidYMax slice" aria-hidden style={{ position: 'absolute', inset: 0 }}>
      {gate(360, 330, 800)}
      {gate(270, 440, 700)}
      {gate(185, 550, 600)}
      {gate(110, 660, 400)}
      {gate(50, 770, 200)}
    </svg>
  )
}

export function Login({ title, onLogin }: { title: string; onLogin(username: string, password: string): Promise<void> }) {
  const [username, setUsername] = useState(rememberedUsername)
  const [password, setPassword] = useState('')
  const [keep, setKeep] = useState(!!username)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onLogin(username.trim(), password)
      void remember(keep, username.trim(), password)
    } catch (x) {
      setError(errorText(x))
      setBusy(false)
    }
  }
  return (
    <Flex minH="100dvh">
      <Box flex="1.1" position="relative" overflow="hidden" bg="brand.900" color="white" hideBelow="md">
        <Gates />
        <Stack position="relative" px={{ md: '10', xl: '16' }} pt={{ md: '12', xl: '16' }} gap="3">
          <Text textStyle={{ md: '4xl', xl: '5xl' }} fontWeight="semibold" letterSpacing="-0.02em">{title}</Text>
          <Text textStyle="lg" color="brand.200">{t('login.slogan')}</Text>
        </Stack>
      </Box>
      <Center flex="1" px="6" py="10">
        <form onSubmit={submit} style={{ width: '100%', maxWidth: 360 }}>
          <Stack gap="6">
            <Stack gap="5" mb="2">
              <Image src="/logo.svg" alt="" boxSize="11" />
              <Text hideFrom="md" textStyle="lg" fontWeight="semibold" mb="-3">{title}</Text>
              <Heading as="h1" textStyle="3xl" fontWeight="semibold">{t('login.title')}</Heading>
            </Stack>
            {error && (
              <Alert.Root status="error"><Alert.Indicator /><Alert.Title>{error}</Alert.Title></Alert.Root>
            )}
            <Field.Root required>
              <Field.Label>{t('username')}</Field.Label>
              <Input size="lg" name="username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus={!username} />
            </Field.Root>
            <Field.Root required>
              <Field.Label>{t('password')}</Field.Label>
              <PasswordInput value={password} onChange={setPassword} autoFocus={!!username} />
            </Field.Root>
            <Checkbox.Root checked={keep} onCheckedChange={(e) => setKeep(!!e.checked)} alignSelf="flex-start" minH={{ base: '11', md: 'auto' }}>
              <Checkbox.HiddenInput />
              <Checkbox.Control />
              <Checkbox.Label fontWeight="normal">{t('login.remember')}</Checkbox.Label>
            </Checkbox.Root>
            <Button type="submit" size="xl" loading={busy} w="full">{t('login.title')}</Button>
            <Flex justify="space-between" align="center" gap="4" textStyle="sm" color="fg.muted">
              <Text>{t('login.forgot')}</Text>
              <Button type="button" size="sm" variant="ghost" colorPalette="gray" color="fg.muted" me="-3" onClick={switchLanguage}>{otherLanguage}</Button>
            </Flex>
          </Stack>
        </form>
      </Center>
    </Flex>
  )
}
