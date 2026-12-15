import { Badge, Button, Field, HStack, Input, NativeSelect, Table, Text } from '@chakra-ui/react'
import { useState } from 'react'
import type { AdminInfo } from './admins'
import { SecretDialog } from './apps'
import { fmtTime, FormDialog, ListView, notify, PageHeader, TableBox, useHub, useLoad } from './hub'

interface RegisterKey {
  id: number
  name: string
  owner_id: number
  owner: string
  key_prefix: string
  apps: string[]
  created_by: string
  created_at: string
  last_used_at: string | null
  revoked_at: string | null
  secret?: string
}

/** Picks the super admin of a new system; only a top-level super admin may appoint someone else. */
export function OwnerField({ value, onChange, hint }: { value?: number; onChange(id: number): void; hint?: string }) {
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
      {hint && <Field.HelperText>{hint}</Field.HelperText>}
    </Field.Root>
  )
}

export function RegisterKeys() {
  const { api, t, can, locale } = useHub()
  const list = useLoad(() => api<{ items: RegisterKey[] }>('/v1/admin/register-keys'))
  const write = can('admingate/keys:write')
  const [dlg, setDlg] = useState<{ kind: 'create' } | { kind: 'secret' | 'rotate' | 'revoke'; key: RegisterKey } | null>(null)
  const [name, setName] = useState('')
  const [owner, setOwner] = useState<number>()
  const reveal = (key: RegisterKey) => {
    list.reload()
    setTimeout(() => setDlg({ kind: 'secret', key })) // after the form dialog has closed
  }
  return (
    <>
      <PageHeader title={t('admin.register-keys')} note={t('reg.note')}>
        {write && <Button size="sm" onClick={() => (setName(''), setOwner(undefined), setDlg({ kind: 'create' }))}>{t('keys.new')}</Button>}
      </PageHeader>
      <ListView load={list} empty={t('reg.none')}>
        {(items) => (
          <TableBox>
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>{t('name')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('keys.prefix')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('apps.owner')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('reg.apps')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('keys.created')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('keys.lastUsed')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="1" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((k) => (
                  <Table.Row key={k.id} opacity={k.revoked_at ? 0.6 : 1}>
                    <Table.Cell fontWeight="medium" whiteSpace="nowrap">{k.name}</Table.Cell>
                    <Table.Cell fontFamily="mono" textStyle="xs" whiteSpace="nowrap">{k.key_prefix}…</Table.Cell>
                    <Table.Cell whiteSpace="nowrap">{k.owner}</Table.Cell>
                    <Table.Cell>
                      <HStack gap="1" wrap="wrap">
                        {k.apps.length ? k.apps.map((a) => <Badge key={a} colorPalette="gray" variant="outline" fontFamily="mono">{a}</Badge>) : '—'}
                      </HStack>
                    </Table.Cell>
                    <Table.Cell color="fg.muted" whiteSpace="nowrap">{fmtTime(locale, k.created_at)} · {k.created_by}</Table.Cell>
                    <Table.Cell color="fg.muted" whiteSpace="nowrap">{fmtTime(locale, k.last_used_at)}</Table.Cell>
                    <Table.Cell whiteSpace="nowrap">
                      {k.revoked_at ? (
                        <Badge colorPalette="gray" title={fmtTime(locale, k.revoked_at)}>{t('keys.revoked')}</Badge>
                      ) : (
                        write && (
                          <>
                            <Button size="xs" variant="ghost" colorPalette="gray" onClick={() => setDlg({ kind: 'rotate', key: k })}>{t('reg.rotate')}</Button>
                            <Button size="xs" variant="ghost" colorPalette="red" onClick={() => setDlg({ kind: 'revoke', key: k })}>{t('keys.revoke')}</Button>
                          </>
                        )
                      )}
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </TableBox>
        )}
      </ListView>
      {dlg?.kind === 'create' && (
        <FormDialog
          title={t('keys.new')}
          submit={t('create')}
          onClose={() => setDlg(null)}
          onSubmit={async () => reveal(await api<RegisterKey>('/v1/admin/register-keys', 'POST', { name, owner_id: owner }))}
        >
          <Field.Root required>
            <Field.Label>{t('name')}</Field.Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="payments-team" />
            <Field.HelperText>{t('reg.hint')}</Field.HelperText>
          </Field.Root>
          <OwnerField value={owner} onChange={setOwner} hint={t('reg.ownerHint')} />
        </FormDialog>
      )}
      {dlg?.kind === 'rotate' && (
        <FormDialog
          title={t('reg.rotate')}
          submit={t('reg.rotate')}
          danger
          onClose={() => setDlg(null)}
          onSubmit={async () => reveal(await api<RegisterKey>(`/v1/admin/register-keys/${dlg.key.id}/rotate`, 'POST'))}
        >
          <Text>{t('reg.rotateConfirm', { name: dlg.key.name })}</Text>
        </FormDialog>
      )}
      {dlg?.kind === 'revoke' && (
        <FormDialog
          title={t('keys.revoke')}
          submit={t('keys.revoke')}
          danger
          onClose={() => setDlg(null)}
          onSubmit={async () => {
            await api(`/v1/admin/register-keys/${dlg.key.id}`, 'DELETE')
            notify(t('keys.revokedOk'))
            list.reload()
          }}
        >
          <Text>{t('reg.revokeConfirm', { name: dlg.key.name })}</Text>
        </FormDialog>
      )}
      {dlg?.kind === 'secret' && <SecretDialog secret={dlg.key.secret ?? ''} onClose={() => setDlg(null)} />}
    </>
  )
}
