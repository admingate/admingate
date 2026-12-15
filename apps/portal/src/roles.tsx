import { Badge, Box, Button, Field, HStack, Input, Stack, Table, Text, Textarea } from '@chakra-ui/react'
import { useMemo, useState } from 'react'
import type { Role } from './admins'
import { Check, Empty, ErrorBox, fmtTime, FormDialog, ListView, Loading, notify, PageHeader, TableBox, useHub, useLoad } from './hub'

export interface Permission {
  code: string
  app_code: string
  name: string
  type: string
  sort: number
  unused: boolean
}

export function Roles() {
  const { api, t, can, locale } = useHub()
  const list = useLoad(() => api<{ items: Role[] }>('/v1/admin/roles'))
  const [dlg, setDlg] = useState<{ kind: 'edit' | 'delete'; role?: Role } | null>(null)
  const write = can('admingate/roles:write')
  return (
    <>
      <PageHeader title={t('admin.roles')}>
        {write && <Button size="sm" onClick={() => setDlg({ kind: 'edit' })}>{t('roles.new')}</Button>}
      </PageHeader>
      <ListView load={list}>
        {(items) => (
          <TableBox>
            <Table.Root size="sm" interactive>
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>{t('name')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('description')}</Table.ColumnHeader>
                  <Table.ColumnHeader textAlign="end">{t('admin.permissions')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('updatedAt')}</Table.ColumnHeader>
                  {write && <Table.ColumnHeader w="1" />}
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((r) => (
                  <Table.Row key={r.id}>
                    <Table.Cell fontWeight="medium">{r.name}</Table.Cell>
                    <Table.Cell color="fg.muted" maxW="360px">
                      <Text truncate>{r.description || '—'}</Text>
                    </Table.Cell>
                    <Table.Cell textAlign="end">{r.permissions.length}</Table.Cell>
                    <Table.Cell color="fg.muted" whiteSpace="nowrap">{fmtTime(locale, r.updated_at)}</Table.Cell>
                    {write && (
                      <Table.Cell whiteSpace="nowrap">
                        <Button colorPalette="gray" size="xs" variant="ghost" onClick={() => setDlg({ kind: 'edit', role: r })}>{t('edit')}</Button>
                        <Button size="xs" variant="ghost" colorPalette="red" onClick={() => setDlg({ kind: 'delete', role: r })}>{t('delete')}</Button>
                      </Table.Cell>
                    )}
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </TableBox>
        )}
      </ListView>
      {dlg?.kind === 'edit' && <RoleDialog role={dlg.role} onClose={() => setDlg(null)} onDone={list.reload} />}
      {dlg?.kind === 'delete' && (
        <FormDialog
          title={t('roles.delete')}
          danger
          submit={t('delete')}
          onClose={() => setDlg(null)}
          onSubmit={async () => {
            await api(`/v1/admin/roles/${dlg.role!.id}`, 'DELETE')
            notify(t('deleted'))
            list.reload()
          }}
        >
          <Text>{t('roles.deleteConfirm', { name: dlg.role!.name })}</Text>
        </FormDialog>
      )}
    </>
  )
}

function RoleDialog({ role, onClose, onDone }: { role?: Role; onClose(): void; onDone(): void }) {
  const { api, t } = useHub()
  const [name, setName] = useState(role?.name ?? '')
  const [description, setDescription] = useState(role?.description ?? '')
  const [perms, setPerms] = useState(() => new Set(role?.permissions))
  const save = async () => {
    const body = { name, description, permissions: [...perms].sort() }
    if (role) await api(`/v1/admin/roles/${role.id}`, 'PATCH', body)
    else await api('/v1/admin/roles', 'POST', body)
    notify(t('saved'))
    onDone()
  }
  return (
    <FormDialog title={role ? `${t('edit')} · ${role.name}` : t('roles.new')} onClose={onClose} onSubmit={save} size="lg">
      <Field.Root required>
        <Field.Label>{t('name')}</Field.Label>
        <Input value={name} onChange={(e) => setName(e.target.value)} />
      </Field.Root>
      <Field.Root>
        <Field.Label>{t('description')}</Field.Label>
        <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field.Root>
      <Stack gap="1.5">
        <Text textStyle="sm" fontWeight="medium">
          {t('admin.permissions')} ({perms.size})
        </Text>
        <PermissionPicker value={perms} onChange={setPerms} />
      </Stack>
    </FormDialog>
  )
}

/** Checkbox list of every permission, grouped by app, with a filter; unused permissions are flagged. */
function PermissionPicker({ value, onChange }: { value: Set<string>; onChange(v: Set<string>): void }) {
  const { api, t } = useHub()
  const all = useLoad(() => api<{ items: Permission[] }>('/v1/admin/permissions'))
  const [q, setQ] = useState('')
  const groups = useMemo(() => {
    const m = new Map<string, Permission[]>()
    const needle = q.trim().toLowerCase()
    for (const p of all.data?.items ?? [])
      if (!needle || p.code.toLowerCase().includes(needle) || p.name.toLowerCase().includes(needle)) m.set(p.app_code, [...(m.get(p.app_code) ?? []), p])
    return [...m]
  }, [all.data, q])
  const set = (codes: string[], on: boolean) => {
    const next = new Set(value)
    codes.forEach((c) => (on ? next.add(c) : next.delete(c)))
    onChange(next)
  }
  if (all.error) return <ErrorBox error={all.error} retry={all.reload} />
  if (!all.data) return <Loading />
  return (
    <Stack gap="2" w="full">
      <Input size="sm" placeholder={t('filter')} value={q} onChange={(e) => setQ(e.target.value)} />
      <Box borderWidth="1px" borderRadius="md" maxH="320px" overflowY="auto">
        {groups.length === 0 && <Empty title={t('empty')} />}
        {groups.map(([app, items]) => {
          const codes = items.map((p) => p.code)
          const n = codes.filter((c) => value.has(c)).length
          return (
            <Box key={app} borderBottomWidth="1px" _last={{ borderBottomWidth: 0 }}>
              <HStack px="3" py="2" bg="bg.muted" justify="space-between" position="sticky" top="0" zIndex="1">
                <Check checked={n === codes.length || (n > 0 && 'indeterminate')} onChange={(on) => set(codes, on)}>
                  <Text as="span" fontWeight="semibold">{app}</Text>
                </Check>
                <Text textStyle="xs" color="fg.muted">{n} / {codes.length}</Text>
              </HStack>
              <Stack gap="2" px="3" py="2">
                {items.map((p) => (
                  <Check key={p.code} checked={value.has(p.code)} onChange={(on) => set([p.code], on)}>
                    <Text as="span">{p.name}</Text>{' '}
                    <Text as="span" fontFamily="mono" textStyle="xs" color="fg.muted">{p.code}</Text>{' '}
                    {p.type === 'menu' && <Badge colorPalette="gray" size="xs" variant="outline">{t('perm.menu')}</Badge>}{' '}
                    {p.unused && <Badge size="xs" colorPalette="orange">{t('perm.unused')}</Badge>}
                  </Check>
                ))}
              </Stack>
            </Box>
          )
        })}
      </Box>
    </Stack>
  )
}
