import { Badge, Button, Field, HStack, IconButton, Input, Menu, Portal, SimpleGrid, Stack, Table, Text } from '@chakra-ui/react'
import { useState } from 'react'
import { MIN_PASSWORD } from './account'
import { Check, errorText, fmtTime, FormDialog, ListView, notify, PageHeader, TableBox, Toggle, useHub, useLoad } from './hub'

export interface AdminInfo {
  id: number
  username: string
  name: string
  enabled: boolean
  is_super: boolean
  /** Top-level roles. */
  role_ids: number[]
  super_apps: string[]
  /** Roles granted by the systems, as '<app>/<role name>'. */
  app_roles: string[]
  locked_until: string | null
  created_at: string
  updated_at: string
}
export interface Role {
  id: number
  name: string
  description: string
  permissions: string[]
  created_at: string
  updated_at: string
}
interface Session {
  id: string
  created_at: string
  last_active_at: string
  expires_at: string
  ip: string
  user_agent: string
}

type Dlg = { kind: 'create' | 'edit' | 'password' | 'sessions'; admin?: AdminInfo } | null

export function Admins() {
  const { api, t, can, profile, locale } = useHub()
  const list = useLoad(() => api<{ items: AdminInfo[] }>('/v1/admin/admins'))
  const roles = useLoad(() => (can('admingate/roles:read') ? api<{ items: Role[] }>('/v1/admin/roles') : Promise.resolve({ items: [] as Role[] })))
  const [dlg, setDlg] = useState<Dlg>(null)
  const write = can('admingate/admins:write')
  const editable = (a: AdminInfo) => write && (!a.is_super || profile.is_super)
  const roleName = (id: number) => roles.data?.items.find((r) => r.id === id)?.name ?? `#${id}`

  const toggle = async (a: AdminInfo) => {
    try {
      await api(`/v1/admin/admins/${a.id}`, 'PATCH', { enabled: !a.enabled })
      notify(t(a.enabled ? 'admins.disabled' : 'admins.enabled'))
      list.reload()
    } catch (e) {
      notify(errorText(t, e), 'error')
    }
  }

  return (
    <>
      <PageHeader title={t('admin.admins')}>
        {write && <Button size="sm" onClick={() => setDlg({ kind: 'create' })}>{t('admins.new')}</Button>}
      </PageHeader>
      <ListView load={list}>
        {(items) => (
          <TableBox>
            <Table.Root size="sm" interactive>
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>{t('username')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('name')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('admin.roles')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('status')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('createdAt')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="1" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((a) => {
                  const locked = a.locked_until && Date.parse(a.locked_until) > Date.now()
                  return (
                    <Table.Row key={a.id}>
                      <Table.Cell fontWeight="medium">
                        <HStack gap="2">
                          {a.username}
                          {a.is_super && <Badge colorPalette="purple">{t('super')}</Badge>}
                        </HStack>
                      </Table.Cell>
                      <Table.Cell>{a.name}</Table.Cell>
                      <Table.Cell>
                        <HStack gap="1" wrap="wrap">
                          {a.role_ids.map((id) => (
                            <Badge colorPalette="gray" key={id} variant="outline">
                              {roleName(id)}
                            </Badge>
                          ))}
                          {a.super_apps.map((c) => (
                            <Badge colorPalette="purple" key={`super/${c}`} variant="outline">{t('admins.superOf', { app: c })}</Badge>
                          ))}
                          {a.app_roles.map((r) => (
                            <Badge colorPalette="blue" key={r} variant="outline">{r}</Badge>
                          ))}
                        </HStack>
                      </Table.Cell>
                      <Table.Cell>
                        {!a.enabled ? (
                          <Badge colorPalette="gray">{t('disabled')}</Badge>
                        ) : locked ? (
                          <Badge colorPalette="orange" title={fmtTime(locale, a.locked_until)}>{t('locked')}</Badge>
                        ) : (
                          <Badge colorPalette="green">{t('active')}</Badge>
                        )}
                      </Table.Cell>
                      <Table.Cell color="fg.muted" whiteSpace="nowrap">{fmtTime(locale, a.created_at)}</Table.Cell>
                      <Table.Cell>
                        <Menu.Root positioning={{ placement: 'bottom-end' }}>
                          <Menu.Trigger asChild>
                            <IconButton colorPalette="gray" size="xs" variant="ghost" aria-label={t('actions')}>
                              ⋯
                            </IconButton>
                          </Menu.Trigger>
                          <Portal>
                            <Menu.Positioner>
                              <Menu.Content>
                                {editable(a) && (
                                  <>
                                    <Menu.Item value="edit" onSelect={() => setDlg({ kind: 'edit', admin: a })}>{t('edit')}</Menu.Item>
                                    {/* Own password: user menu → change password (needs the old one). */}
                                    {a.id !== profile.id && (
                                      <Menu.Item value="password" onSelect={() => setDlg({ kind: 'password', admin: a })}>{t('admins.resetPassword')}</Menu.Item>
                                    )}
                                  </>
                                )}
                                <Menu.Item value="sessions" onSelect={() => setDlg({ kind: 'sessions', admin: a })}>{t('admins.sessions')}</Menu.Item>
                                {editable(a) && a.id !== profile.id && (
                                  <Menu.Item value="toggle" color={a.enabled ? 'fg.error' : undefined} onSelect={() => toggle(a)}>
                                    {t(a.enabled ? 'disable' : 'enable')}
                                  </Menu.Item>
                                )}
                              </Menu.Content>
                            </Menu.Positioner>
                          </Portal>
                        </Menu.Root>
                      </Table.Cell>
                    </Table.Row>
                  )
                })}
              </Table.Body>
            </Table.Root>
          </TableBox>
        )}
      </ListView>
      {dlg?.kind === 'create' || dlg?.kind === 'edit' ? (
        <AdminDialog admin={dlg.admin} roles={roles.data?.items} onClose={() => setDlg(null)} onDone={list.reload} />
      ) : dlg?.kind === 'password' ? (
        <PasswordDialog admin={dlg.admin!} onClose={() => setDlg(null)} />
      ) : dlg?.kind === 'sessions' ? (
        <SessionsDialog admin={dlg.admin!} onClose={() => setDlg(null)} />
      ) : null}
    </>
  )
}

function AdminDialog({ admin, roles, onClose, onDone }: { admin?: AdminInfo; roles?: Role[]; onClose(): void; onDone(): void }) {
  const { api, t, profile, can } = useHub()
  const [f, setF] = useState({
    username: '',
    name: admin?.name ?? '',
    password: '',
    role_ids: admin?.role_ids ?? [],
    enabled: admin?.enabled ?? true,
    is_super: admin?.is_super ?? false,
  })
  const save = async () => {
    const common = { name: f.name, role_ids: f.role_ids, ...(profile.is_super && { is_super: f.is_super }) }
    if (admin) await api(`/v1/admin/admins/${admin.id}`, 'PATCH', { ...common, enabled: f.enabled })
    else await api('/v1/admin/admins', 'POST', { ...common, username: f.username, password: f.password })
    notify(t('saved'))
    onDone()
  }
  const toggleRole = (id: number, on: boolean) => setF({ ...f, role_ids: on ? [...f.role_ids, id] : f.role_ids.filter((x) => x !== id) })
  return (
    <FormDialog title={admin ? `${t('edit')} · ${admin.username}` : t('admins.new')} onClose={onClose} onSubmit={save}>
      {!admin && (
        <Field.Root required>
          <Field.Label>{t('username')}</Field.Label>
          <Input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoComplete="off" />
        </Field.Root>
      )}
      <Field.Root required>
        <Field.Label>{t('name')}</Field.Label>
        <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </Field.Root>
      {!admin && (
        <Field.Root required>
          <Field.Label>{t('password')}</Field.Label>
          <Input type="password" value={f.password} minLength={MIN_PASSWORD} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
          <Field.HelperText>{t('password.min', { n: MIN_PASSWORD })}</Field.HelperText>
        </Field.Root>
      )}
      {can('admingate/roles:read') && (
        <Stack gap="1.5">
          <Text textStyle="sm" fontWeight="medium">{t('roles.top')}</Text>
          {roles?.length ? (
            <SimpleGrid columns={{ base: 1, sm: 2 }} gap="2" w="full">
              {roles.map((r) => (
                <Check key={r.id} checked={f.role_ids.includes(r.id)} onChange={(on) => toggleRole(r.id, on)}>
                  {r.name}
                </Check>
              ))}
            </SimpleGrid>
          ) : (
            <Text textStyle="sm" color="fg.muted">{t('roles.none')}</Text>
          )}
          <Text textStyle="xs" color="fg.muted">{t('admins.rolesHint')}</Text>
        </Stack>
      )}
      {admin && admin.id !== profile.id && (
        <Toggle checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })}>
          {t('enabled')}
        </Toggle>
      )}
      {profile.is_super && (
        <Stack gap="1">
          <Toggle checked={f.is_super} onChange={(v) => setF({ ...f, is_super: v })}>
            {t('admins.super')}
          </Toggle>
          <Text textStyle="xs" color="fg.muted">{t('admins.superHint')}</Text>
        </Stack>
      )}
    </FormDialog>
  )
}

function PasswordDialog({ admin, onClose }: { admin: AdminInfo; onClose(): void }) {
  const { api, t } = useHub()
  const [password, setPassword] = useState('')
  return (
    <FormDialog
      title={`${t('admins.resetPassword')} · ${admin.username}`}
      onClose={onClose}
      onSubmit={async () => {
        await api(`/v1/admin/admins/${admin.id}`, 'PATCH', { password })
        notify(t('saved'))
      }}
    >
      <Field.Root required>
        <Field.Label>{t('account.new')}</Field.Label>
        <Input type="password" value={password} minLength={MIN_PASSWORD} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        <Field.HelperText>{t('password.min', { n: MIN_PASSWORD })} {t('admins.resetHint')}</Field.HelperText>
      </Field.Root>
    </FormDialog>
  )
}

function SessionsDialog({ admin, onClose }: { admin: AdminInfo; onClose(): void }) {
  const { api, t, can, locale } = useHub()
  const list = useLoad(() => api<{ items: Session[] }>(`/v1/admin/admins/${admin.id}/sessions`))
  const kick = can('admingate/sessions:write')
  const revoke = async (sid?: string) => {
    try {
      await api(`/v1/admin/admins/${admin.id}/sessions${sid ? `/${sid}` : ''}`, 'DELETE')
      notify(t('admins.kicked'))
      list.reload()
    } catch (e) {
      notify(errorText(t, e), 'error')
    }
  }
  return (
    <FormDialog title={`${t('admins.sessions')} · ${admin.username}`} onClose={onClose} onSubmit={async () => {}} hideSubmit size="xl">
      <ListView load={list} empty={t('admins.noSessions')}>
        {(items) => (
          <Stack gap="3">
            {kick && (
              <Button size="xs" variant="outline" colorPalette="red" alignSelf="flex-end" onClick={() => revoke()}>
                {t('admins.kickAll')}
              </Button>
            )}
            <TableBox>
              <Table.Root size="sm">
                <Table.Header>
                  <Table.Row>
                    <Table.ColumnHeader>{t('sessions.device')}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t('sessions.lastActive')}</Table.ColumnHeader>
                    <Table.ColumnHeader>{t('sessions.expires')}</Table.ColumnHeader>
                    {kick && <Table.ColumnHeader w="1" />}
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {items.map((s) => (
                    <Table.Row key={s.id}>
                      <Table.Cell maxW="260px">
                        <Text truncate title={s.user_agent}>{s.user_agent || '—'}</Text>
                        <Text textStyle="xs" color="fg.muted">
                          {s.ip} · {t('createdAt')} {fmtTime(locale, s.created_at)}
                        </Text>
                      </Table.Cell>
                      <Table.Cell whiteSpace="nowrap">{fmtTime(locale, s.last_active_at)}</Table.Cell>
                      <Table.Cell whiteSpace="nowrap">{fmtTime(locale, s.expires_at)}</Table.Cell>
                      {kick && (
                        <Table.Cell>
                          <Button size="xs" variant="ghost" colorPalette="red" onClick={() => revoke(s.id)}>
                            {t('admins.kick')}
                          </Button>
                        </Table.Cell>
                      )}
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table.Root>
            </TableBox>
          </Stack>
        )}
      </ListView>
    </FormDialog>
  )
}
