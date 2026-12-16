import { Badge, Button, Field, NativeSelect, SimpleGrid, Stack, Table, Text } from '@chakra-ui/react'
import { useState } from 'react'
import { Held, type Role } from './admins'
import { Check, contains, FormDialog, ListView, notify, PageHeader, Search, Select, TableBox, Toggle, Toolbar, useHub, useLoad } from './hub'

interface Member {
  id: number
  username: string
  name: string
  enabled: boolean
  is_super: boolean
  is_app_super: boolean
  /** Roles of this app. */
  role_ids: number[]
  /** A top-level role also grants permissions of this app. */
  via_top: boolean
}

/** Who may do what in one app, for its super admins. Top-level super admins reach every app and are not members of any. */
export function Members({ app }: { app: string }) {
  const { api, t } = useHub()
  const base = `/v1/admin/apps/${app}`
  const list = useLoad(() => api<{ items: Member[] }>(`${base}/members`), [base])
  const roles = useLoad(() => api<{ items: Role[] }>(`${base}/roles`), [base])
  const [q, setQ] = useState('')
  const [role, setRole] = useState('')
  const [target, setTarget] = useState<Member | 'new' | null>(null)
  const isMember = (m: Member) => m.is_app_super || m.via_top || m.role_ids.length > 0
  const members = list.data?.items.filter(isMember)
  const others = list.data?.items.filter((m) => !isMember(m) && !m.is_super && m.enabled) ?? []
  const items = members
    ?.filter((m) => contains(q, m.username, m.name) && (!role || (role === 'super' ? m.is_app_super : m.role_ids.includes(Number(role)))))
    .sort((a, b) => Number(b.is_app_super) - Number(a.is_app_super) || a.id - b.id)
  return (
    <>
      <PageHeader title="" note={t('members.note')}>
        <Button size="sm" disabled={!list.data || !roles.data} onClick={() => setTarget('new')}>{t('members.add')}</Button>
      </PageHeader>
      <Toolbar count={items && t('members.count', { n: items.length })} onClear={q || role ? () => (setQ(''), setRole('')) : undefined}>
        <Search label={t('members.search')} value={q} onChange={setQ} />
        <Select label={t('admin.roles')} value={role} onChange={setRole}>
          <option value="super">{t('super')}</option>
          {roles.data?.items.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </Select>
      </Toolbar>
      <ListView load={{ ...list, data: items && { items }, error: list.error ?? roles.error, reload: () => (list.reload(), roles.reload()) }} empty={members?.length ? t('members.none') : t('members.empty')}>
        {(rows) => (
          <TableBox>
            <Table.Root size="sm">
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader w="26%">{t('username')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="26%">{t('name')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('admin.roles')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('status')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="1" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {rows.map((m) => (
                  <Table.Row key={m.id} _hover={{ bg: 'bg.subtle' }}>
                    <Table.Cell fontWeight="medium" whiteSpace="nowrap">{m.username}</Table.Cell>
                    <Table.Cell whiteSpace="nowrap">{m.name}</Table.Cell>
                    <Table.Cell>
                      <Held access={{ super: m.is_app_super, roles: m.role_ids.map((id) => roles.data?.items.find((r) => r.id === id)?.name ?? `#${id}`), viaTop: m.via_top }} />
                    </Table.Cell>
                    <Table.Cell whiteSpace="nowrap">
                      {m.enabled ? <Text color="fg.muted">{t('active')}</Text> : <Badge colorPalette="red">{t('disabled')}</Badge>}
                    </Table.Cell>
                    <Table.Cell whiteSpace="nowrap" textAlign="end">
                      <Button colorPalette="gray" size="xs" variant="ghost" onClick={() => setTarget(m)}>{t('members.edit')}</Button>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </TableBox>
        )}
      </ListView>
      {target && (
        <MemberDialog base={base} member={target === 'new' ? undefined : target} others={others} roles={roles.data?.items ?? []} onClose={() => setTarget(null)} onDone={list.reload} />
      )}
    </>
  )
}

/** Without `member` one of `others` is picked first. */
function MemberDialog({ base, member, others, roles, onClose, onDone }: { base: string; member?: Member; others: Member[]; roles: Role[]; onClose(): void; onDone(): void }) {
  const { api, t, profile } = useHub()
  const [picked, setPicked] = useState('')
  const [ids, setIds] = useState(member?.role_ids ?? [])
  const [isSuper, setIsSuper] = useState(member?.is_app_super ?? false)
  const save = async () => {
    const id = member?.id ?? Number(picked)
    if (!member && !ids.length && !isSuper) throw new Error(t('members.pickRole'))
    try {
      if (isSuper !== (member?.is_app_super ?? false)) await api(`${base}/super-admins/${id}`, isSuper ? 'PUT' : 'DELETE')
      await api(`${base}/members/${id}`, 'PUT', { role_ids: ids })
      notify(t('saved'))
    } finally {
      onDone() // also after a failure: the first call may have gone through
    }
  }
  return (
    <FormDialog title={member ? `${t('members.edit')} · ${member.username}` : t('members.add')} onClose={onClose} onSubmit={save}>
      {!member && (
        <Field.Root required>
          <Field.Label>{t('members.account')}</Field.Label>
          <NativeSelect.Root size="sm">
            <NativeSelect.Field value={picked} onChange={(e) => setPicked(e.target.value)}>
              <option value="">{t('members.pick')}</option>
              {others.map((m) => <option key={m.id} value={m.id}>{`${m.username} · ${m.name}`}</option>)}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <Field.HelperText>{t('members.pickHint')}</Field.HelperText>
        </Field.Root>
      )}
      <Stack gap="1.5">
        <Text textStyle="sm" fontWeight="medium">{t('admin.roles')}</Text>
        {roles.length ? (
          <SimpleGrid columns={{ base: 1, sm: 2 }} gap="2" w="full">
            {roles.map((r) => (
              <Check key={r.id} checked={ids.includes(r.id)} onChange={(on) => setIds(on ? [...ids, r.id] : ids.filter((x) => x !== r.id))}>
                {r.name}
              </Check>
            ))}
          </SimpleGrid>
        ) : (
          <Text textStyle="sm" color="fg.muted">{t('members.noRoles')}</Text>
        )}
        {member?.via_top && <Text textStyle="xs" color="fg.muted">{t('members.viaTopHint')}</Text>}
        {member && !member.via_top && <Text textStyle="xs" color="fg.muted">{t('members.removeHint')}</Text>}
      </Stack>
      {profile.is_super && (
        <Stack gap="1">
          <Toggle checked={isSuper} onChange={setIsSuper}>{t('members.appSuper')}</Toggle>
          <Text textStyle="xs" color="fg.muted">{t('members.appSuperHint')}</Text>
        </Stack>
      )}
    </FormDialog>
  )
}
