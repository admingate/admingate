import { Alert, Box, Button, Field, Input, Stack, Text } from '@chakra-ui/react'
import { useState, type FormEvent } from 'react'
import { errorText, notify, PageHeader, useHub } from './hub'

export const MIN_PASSWORD = 10

export function Account() {
  const { t, api } = useHub()
  const [form, setForm] = useState({ old: '', next: '', confirm: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value })
  const mismatch = form.confirm !== '' && form.confirm !== form.next
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (mismatch) return
    setBusy(true)
    setError('')
    try {
      await api('/v1/auth/password', 'POST', { old_password: form.old, new_password: form.next })
      setForm({ old: '', next: '', confirm: '' })
      notify(t('account.changed'))
    } catch (x) {
      setError(errorText(t, x))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Box maxW="420px">
      <PageHeader title={t('account.password')} />
      <Box as="form" onSubmit={submit} bg="bg" borderWidth="1px" borderRadius="md" p="5">
        <Stack gap="4">
          {error && (
            <Alert.Root status="error" size="sm">
              <Alert.Indicator />
              <Alert.Title>{error}</Alert.Title>
            </Alert.Root>
          )}
          <Field.Root required>
            <Field.Label>{t('account.old')}</Field.Label>
            <Input type="password" value={form.old} onChange={set('old')} autoComplete="current-password" />
          </Field.Root>
          <Field.Root required>
            <Field.Label>{t('account.new')}</Field.Label>
            <Input type="password" value={form.next} onChange={set('next')} minLength={MIN_PASSWORD} autoComplete="new-password" />
            <Field.HelperText>{t('password.min', { n: MIN_PASSWORD })}</Field.HelperText>
          </Field.Root>
          <Field.Root required invalid={mismatch}>
            <Field.Label>{t('account.confirm')}</Field.Label>
            <Input type="password" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" />
            <Field.ErrorText>{t('account.mismatch')}</Field.ErrorText>
          </Field.Root>
          <Text textStyle="xs" color="fg.muted">
            {t('account.othersRevoked')}
          </Text>
          <Button type="submit" loading={busy} alignSelf="flex-start">
            {t('account.submit')}
          </Button>
        </Stack>
      </Box>
    </Box>
  )
}
