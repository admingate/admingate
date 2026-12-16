import { Badge, Box, Button, Field, HStack, Input, NativeSelect, Stack, Table, Text, Textarea } from '@chakra-ui/react'
import { isSuperOf } from 'admingate'
import { Fragment, useMemo, useState } from 'react'
import type { Role } from './admins'
import { Check, contains, Empty, ErrorBox, FormDialog, ListView, Loading, notify, PageHeader, Search, TableBox, Toolbar, useHub, useLoad } from './hub'
import type { T } from './i18n'
import { byGroup } from './route'
import { SystemOptions, SystemRow, SystemSelect, useSystems, type System } from './systems'

export interface Permission {
  code: string
  app_code: string
  name: string
  type: string
  sort: number
  unused: boolean
}

/** API prefix of roles and permissions: those of one system, or the top-level ones. */
export const scopeBase = (app?: string) => (app ? `/v1/admin/apps/${app}` : '/v1/admin')

/** A permission's name; AdminGate's own ones are translated, the others are the app's words. */
export const permLabel = (t: T, p: Pick<Permission, 'code' | 'name'>) => (p.code.startsWith('admingate/') ? t(`perm.${p.code}`, {}, p.name) : p.name)

/** Every role, app by app, or with `app` the roles of that one (for its super admins). */
export function Roles({ app }: { app?: string }) {
  const { api, t, can, profile } = useHub()
  const base = scopeBase(app)
  const list = useLoad(() => api<{ items: Role[] }>(`${base}/roles`), [base])
  const perms = useLoad(() => api<{ items: Permission[] }>(`${base}/permissions`), [base])
  const { systems, find } = useSystems(list.data?.items.map((r) => r.app_code))
  const [q, setQ] = useState('')
  const [place, setPlace] = useState<string | null>(null)
  const [dlg, setDlg] = useState<{ kind: 'edit' | 'delete'; role?: Role } | null>(null)
  const top = can('admingate/roles:write')
  const mayEdit = (code: string) => (code ? isSuperOf(profile, code) : top)
  const own = app ? [] : systems.filter((s) => mayEdit(s.code))
  const permName = (code: string) => {
    const p = perms.data?.items.find((x) => x.code === code)
    return p ? permLabel(t, p) : code
  }
  const shown = list.data?.items.filter((r) => (place === null || r.app_code === place) && contains(q, r.name, r.description))
  const parts = (app ? [app] : ['', ...systems.map((s) => s.code)])
    .map((code) => ({ code, rows: shown?.filter((r) => r.app_code === code) ?? [] }))
    .filter((p) => p.rows.length > 0)
  return (
    <>
      <PageHeader title={app ? '' : t('admin.roles')} note={t(app ? 'roles.appNote' : 'roles.note')}>
        {(app || top || own.length > 0) && <Button size="sm" onClick={() => setDlg({ kind: 'edit' })}>{t('roles.new')}</Button>}
      </PageHeader>
      {!app && (
        <Toolbar count={shown && t('roles.count', { n: shown.length })} onClear={q || place !== null ? () => (setQ(''), setPlace(null)) : undefined}>
          <Search label={t('roles.search')} value={q} onChange={setQ} />
          <SystemSelect systems={systems} value={place} onChange={setPlace} />
        </Toolbar>
      )}
      <ListView load={{ ...list, data: shown && { items: parts } }} empty={list.data?.items.length ? t('roles.noMatch') : t('roles.none')}>
        {(items) => (
          <TableBox>
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader w="22%">{t('name')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="26%">{t('description')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('admin.permissions')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="1" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((part) => (
                  <Fragment key={part.code}>
                    {!app && <SystemRow cols={4} code={part.code} system={find(part.code)} count={part.rows.length} />}
                    {part.rows.map((r) => {
                      const names = r.permissions.map(permName).join(t('listSeparator'))
                      return (
                        <Table.Row key={r.id} _hover={{ bg: 'bg.subtle' }}>
                          <Table.Cell fontWeight="medium">{r.name}</Table.Cell>
                          <Table.Cell color="fg.muted">{r.description || '—'}</Table.Cell>
                          <Table.Cell maxW="0">
                            <HStack gap="2" title={names}>
                              <Text fontVariantNumeric="tabular-nums">{r.permissions.length}</Text>
                              <Text color="fg.muted" truncate>{names}</Text>
                            </HStack>
                          </Table.Cell>
                          <Table.Cell whiteSpace="nowrap" textAlign="end">
                            {mayEdit(r.app_code) && (
                              <>
                                <Button colorPalette="gray" size="xs" variant="ghost" onClick={() => setDlg({ kind: 'edit', role: r })}>{t('edit')}</Button>
                                <Button size="xs" variant="ghost" colorPalette="red" onClick={() => setDlg({ kind: 'delete', role: r })}>{t('delete')}</Button>
                              </>
                            )}
                          </Table.Cell>
                        </Table.Row>
                      )
                    })}
                  </Fragment>
                ))}
              </Table.Body>
            </Table.Root>
          </TableBox>
        )}
      </ListView>
      {dlg?.kind === 'edit' && (
        <RoleDialog app={app} role={dlg.role} places={dlg.role || app ? undefined : { top, own, start: place ?? (top ? '' : own[0]!.code) }} onClose={() => setDlg(null)} onDone={list.reload} />
      )}
      {dlg?.kind === 'delete' && (
        <FormDialog
          title={t('roles.delete')}
          danger
          submit={t('delete')}
          onClose={() => setDlg(null)}
          onSubmit={async () => {
            await api(`${scopeBase(dlg.role!.app_code)}/roles/${dlg.role!.id}`, 'DELETE')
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

/** `places`: where a new role may belong, when that is still to be chosen. */
function RoleDialog({ app, role, places, onClose, onDone }: { app?: string; role?: Role; places?: { top: boolean; own: System[]; start: string }; onClose(): void; onDone(): void }) {
  const { api, t } = useHub()
  const [place, setPlace] = useState(role?.app_code ?? app ?? (places && (places.start ? places.own.some((s) => s.code === places.start) : places.top) ? places.start : (places?.own[0]?.code ?? '')))
  const [name, setName] = useState(role?.name ?? '')
  const [description, setDescription] = useState(role?.description ?? '')
  const [perms, setPerms] = useState(() => new Set(role?.permissions))
  const base = scopeBase(place)
  const save = async () => {
    const body = { name, description, permissions: [...perms].sort() }
    if (role) await api(`${base}/roles/${role.id}`, 'PATCH', body)
    else await api(`${base}/roles`, 'POST', body)
    notify(t('saved'))
    onDone()
  }
  return (
    <FormDialog title={role ? `${t('edit')} · ${role.name}` : t('roles.new')} onClose={onClose} onSubmit={save} size="lg">
      {places && (
        <Field.Root>
          <Field.Label>{t('roles.place')}</Field.Label>
          <NativeSelect.Root size="sm">
            <NativeSelect.Field value={place} onChange={(e) => (setPlace(e.target.value), setPerms(new Set()))}>
              {places.top && <option value="">{t('roles.placeTop')}</option>}
              <SystemOptions groups={byGroup(places.own)} />
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <Field.HelperText>{t(place ? 'roles.appNote' : 'roles.topNote')}</Field.HelperText>
        </Field.Root>
      )}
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
        <PermissionPicker key={place} app={place} value={perms} onChange={setPerms} />
      </Stack>
    </FormDialog>
  )
}

/** Checkbox list of every permission, grouped by app, with a filter; unused permissions are flagged. */
function PermissionPicker({ app, value, onChange }: { app?: string; value: Set<string>; onChange(v: Set<string>): void }) {
  const { api, t } = useHub()
  const { nameOf } = useSystems()
  const all = useLoad(() => api<{ items: Permission[] }>(`${scopeBase(app)}/permissions`))
  const [q, setQ] = useState('')
  const groups = useMemo(() => {
    const m = new Map<string, Permission[]>()
    const needle = q.trim().toLowerCase()
    for (const p of all.data?.items ?? [])
      if (!needle || p.code.toLowerCase().includes(needle) || permLabel(t, p).toLowerCase().includes(needle)) m.set(p.app_code, [...(m.get(p.app_code) ?? []), p])
    return [...m]
  }, [all.data, q, t])
  const set = (codes: string[], on: boolean) => {
    const next = new Set(value)
    codes.forEach((c) => (on ? next.add(c) : next.delete(c)))
    onChange(next)
  }
  if (all.error) return <ErrorBox error={all.error} retry={all.reload} />
  if (!all.data) return <Loading />
  return (
    <Stack gap="2" w="full">
      <Input size="sm" type="search" aria-label={t('perm.search')} placeholder={t('perm.search')} value={q} onChange={(e) => setQ(e.target.value)} />
      <Box borderWidth="1px" borderRadius="md" maxH="320px" overflowY="auto">
        {groups.length === 0 && <Empty title={t('empty')} />}
        {groups.map(([code, items]) => {
          const codes = items.map((p) => p.code)
          const n = codes.filter((c) => value.has(c)).length
          return (
            <Box key={code} borderBottomWidth="1px" _last={{ borderBottomWidth: 0 }}>
              <HStack px="3" py="2" bg="bg.muted" justify="space-between" position="sticky" top="0" zIndex="1">
                <Check checked={n === codes.length || (n > 0 && 'indeterminate')} onChange={(on) => set(codes, on)}>
                  <Text as="span" fontWeight="semibold">{nameOf(code)}</Text>
                </Check>
                <Text textStyle="xs" color="fg.muted">{n} / {codes.length}</Text>
              </HStack>
              <Stack gap="2" px="3" py="2">
                {items.map((p) => (
                  <Check key={p.code} checked={value.has(p.code)} onChange={(on) => set([p.code], on)}>
                    <Text as="span">{permLabel(t, p)}</Text>{' '}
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
