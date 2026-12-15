import { Badge, Box, Button, HStack, Input, SimpleGrid, Stack, Table, Text } from '@chakra-ui/react'
import { useState } from 'react'
import type { Role } from './admins'
import { Check, FormDialog, ListView, notify, PageHeader, TableBox, Toggle, useHub, useLoad } from './hub'

interface Member {
  id: number
  username: string
  name: string
  enabled: boolean
  is_super: boolean
  is_app_super: boolean
  /** Roles of this system. */
  role_ids: number[]
  /** A top-level role also grants permissions of this system. */
  via_top: boolean
}

/** Who may do what in one system, for its super admins. */
export function Members({ app }: { app: string }) {
  const { api, t } = useHub()
  const base = `/v1/admin/apps/${app}`
  const list = useLoad(() => api<{ items: Member[] }>(`${base}/members`), [base])
  const roles = useLoad(() => api<{ items: Role[] }>(`${base}/roles`), [base])
  const [q, setQ] = useState('')
  const [granted, setGranted] = useState(false)
  const [target, setTarget] = useState<Member | null>(null)
  const needle = q.trim().toLowerCase()
  const items = list.data?.items.filter(
    (m) =>
      (!needle || m.username.toLowerCase().includes(needle) || m.name.toLowerCase().includes(needle)) &&
      (!granted || m.is_super || m.is_app_super || m.via_top || m.role_ids.length > 0),
  )
  return (
    <>
      <PageHeader title="" note={t('members.note')}>
        <Box alignSelf="center">
          <Check checked={granted} onChange={setGranted}>{t('members.granted')}</Check>
        </Box>
        <Input size="sm" w="220px" bg="bg" placeholder={t('members.search')} aria-label={t('members.search')} value={q} onChange={(e) => setQ(e.target.value)} />
      </PageHeader>
      <ListView load={{ ...list, data: items && { items }, error: list.error ?? roles.error, reload: () => (list.reload(), roles.reload()) }} empty={t('members.none')}>
        {(rows) => (
          <TableBox>
            <Table.Root size="sm" interactive>
              <Table.Header>
                <Table.Row>
                  <Table.ColumnHeader>{t('username')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('name')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('members.access')}</Table.ColumnHeader>
                  <Table.ColumnHeader>{t('status')}</Table.ColumnHeader>
                  <Table.ColumnHeader w="1" />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {rows.map((m) => (
                  <Table.Row key={m.id}>
                    <Table.Cell fontWeight="medium">{m.username}</Table.Cell>
                    <Table.Cell>{m.name}</Table.Cell>
                    <Table.Cell>
                      <HStack gap="1" wrap="wrap">
                        {m.is_super && <Badge colorPalette="purple">{t('super')}</Badge>}
                        {m.is_app_super && <Badge colorPalette="purple" variant="outline">{t('members.appSuper')}</Badge>}
                        {m.role_ids.map((id) => (
                          <Badge key={id} colorPalette="blue" variant="outline">{roles.data?.items.find((r) => r.id === id)?.name ?? `#${id}`}</Badge>
                        ))}
                        {m.via_top && <Badge colorPalette="gray" variant="outline" title={t('members.viaTopHint')}>{t('members.viaTop')}</Badge>}
                      </HStack>
                    </Table.Cell>
                    <Table.Cell>
                      <Badge colorPalette={m.enabled ? 'green' : 'gray'}>{t(m.enabled ? 'active' : 'disabled')}</Badge>
                    </Table.Cell>
                    <Table.Cell>
                      <Button colorPalette="gray" size="xs" variant="ghost" onClick={() => setTarget(m)}>{t('members.edit')}</Button>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </TableBox>
        )}
      </ListView>
      {target && <MemberDialog base={base} member={target} roles={roles.data?.items ?? []} onClose={() => setTarget(null)} onDone={list.reload} />}
    </>
  )
}

function MemberDialog({ base, member, roles, onClose, onDone }: { base: string; member: Member; roles: Role[]; onClose(): void; onDone(): void }) {
  const { api, t, profile } = useHub()
  const [ids, setIds] = useState(member.role_ids)
  const [isSuper, setIsSuper] = useState(member.is_app_super)
  const save = async () => {
    try {
      if (isSuper !== member.is_app_super) await api(`${base}/super-admins/${member.id}`, isSuper ? 'PUT' : 'DELETE')
      await api(`${base}/members/${member.id}`, 'PUT', { role_ids: ids })
      notify(t('saved'))
    } finally {
      onDone() // also after a failure: the first call may have gone through
    }
  }
  return (
    <FormDialog title={`${t('members.edit')} · ${member.username}`} onClose={onClose} onSubmit={save}>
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
          <Text textStyle="sm" color="fg.muted">{t('roles.none')}</Text>
        )}
        {member.via_top && <Text textStyle="xs" color="fg.muted">{t('members.viaTopHint')}</Text>}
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
