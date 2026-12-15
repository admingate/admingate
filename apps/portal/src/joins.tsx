import { Alert, Badge, Box, Button, Code, Field, Flex, HStack, NativeSelect, Stack, Text } from '@chakra-ui/react'
import { useState } from 'react'
import type { AdminInfo } from './admins'
import { fmtTime, FormDialog, notify, useHub, useLoad, type Join } from './hub'

/** Picks the super admin of a new system; only a top-level super admin may appoint someone else. */
export function OwnerField({ value, onChange }: { value?: number; onChange(id: number): void }) {
  const { api, t, profile } = useHub()
  const admins = useLoad(() => (profile.is_super ? api<{ items: AdminInfo[] }>('/v1/admin/admins') : Promise.resolve({ items: [] as AdminInfo[] })))
  if (!profile.is_super) return null
  return (
    <Field.Root>
      <Field.Label>{t('apps.owner')}</Field.Label>
      <NativeSelect.Root size="sm">
        <NativeSelect.Field value={value ?? profile.id} onChange={(e) => onChange(Number(e.target.value))}>
          <option value={profile.id}>{profile.name} (@{profile.username}) · {t('apps.ownerMe')}</option>
          {admins.data?.items.filter((a) => a.enabled && a.id !== profile.id).map((a) => (
            <option key={a.id} value={a.id}>{a.name} (@{a.username})</option>
          ))}
        </NativeSelect.Field>
        <NativeSelect.Indicator />
      </NativeSelect.Root>
      <Field.HelperText>{t('apps.ownerHint')}</Field.HelperText>
    </Field.Root>
  )
}

/** Backends that asked to join on deploy, for top-level super admins; nothing if there are none. */
export function Joins({ onApproved }: { onApproved(): void }) {
  const { api, t, locale, joins, reloadJoins } = useHub()
  const [dlg, setDlg] = useState<{ kind: 'approve' | 'reject'; join: Join } | null>(null)
  const [owner, setOwner] = useState<number>()
  if (!joins.length && !dlg) return null
  return (
    <Box mb="6">
      <Text fontWeight="semibold">{t('join.title')}</Text>
      <Text textStyle="sm" color="fg.muted" mb="3">{t('join.note')}</Text>
      <Stack gap="2">
        {joins.map((j) => (
          <Flex key={j.id} bg="bg" borderWidth="1px" borderRadius="md" p="3" gap="3" align="center" wrap="wrap">
            <Box flex="1" minW="220px">
              <HStack gap="2" wrap="wrap">
                <Text fontWeight="medium">{j.name}</Text>
                <Badge colorPalette="blue" fontFamily="mono">{j.app_code}</Badge>
                {j.app_exists && <Badge colorPalette="orange">{t('join.existing')}</Badge>}
              </HStack>
              <Text textStyle="xs" color="fg.muted" mt="1">
                {t('join.key')} <Code size="xs">{j.key_prefix}…</Code> · {j.ip} · {fmtTime(locale, j.updated_at)}
              </Text>
            </Box>
            <HStack>
              <Button size="sm" variant="ghost" colorPalette="gray" onClick={() => setDlg({ kind: 'reject', join: j })}>{t('join.reject')}</Button>
              <Button size="sm" onClick={() => (setOwner(undefined), setDlg({ kind: 'approve', join: j }))}>{t('join.approve')}</Button>
            </HStack>
          </Flex>
        ))}
      </Stack>
      {dlg?.kind === 'approve' && (
        <FormDialog
          title={`${t('join.approve')} · ${dlg.join.name}`}
          submit={t('join.approve')}
          onClose={() => setDlg(null)}
          onSubmit={async () => {
            await api(`/v1/admin/registrations/${dlg.join.id}/approve`, 'POST', { owner_id: owner })
            notify(t('join.approved', { name: dlg.join.name }))
            reloadJoins()
            onApproved()
          }}
        >
          {dlg.join.app_exists && (
            <Alert.Root status="warning" size="sm">
              <Alert.Indicator />
              <Alert.Title fontWeight="normal">{t('join.existsWarn', { code: dlg.join.app_code })}</Alert.Title>
            </Alert.Root>
          )}
          <Text textStyle="sm">
            {t('join.check')} <Code>{dlg.join.key_prefix}…</Code>
          </Text>
          <Text textStyle="sm" color="fg.muted">{t('join.counts', { permissions: dlg.join.permissions.length, routes: dlg.join.routes.length })}</Text>
          {dlg.join.public.length > 0 && (
            <Box textStyle="sm">
              <Text>{t('join.public')}</Text>
              {dlg.join.public.map((r) => <Code key={r} display="block" w="fit-content" mt="1">{r}</Code>)}
            </Box>
          )}
          {!dlg.join.app_exists && <OwnerField value={owner} onChange={setOwner} />}
        </FormDialog>
      )}
      {dlg?.kind === 'reject' && (
        <FormDialog
          title={t('join.reject')}
          submit={t('join.reject')}
          danger
          onClose={() => setDlg(null)}
          onSubmit={async () => {
            await api(`/v1/admin/registrations/${dlg.join.id}`, 'DELETE')
            reloadJoins()
          }}
        >
          <Text>{t('join.rejectConfirm', { name: dlg.join.name })}</Text>
        </FormDialog>
      )}
    </Box>
  )
}
