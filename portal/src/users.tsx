import { Box, Button, Text } from '@chakra-ui/react'
import { useState } from 'react'
import { ResetPassword } from './admins'
import { api } from './api'
import { errorText, list, t, time } from './i18n'
import type { Role } from './roles'
import { contains } from './route'
import { Account, ConfirmHere, Empty, Face, HandOver, Loaded, NewPassword, notify, PageHead, Panel, randomPassword, Row, Search, Switcher, Table, Tag, TextLine, Tick, toggled, useLoad } from './ui'

interface User {
  id: number
  username: string
  name: string
  /** Made by this system, which then manages the name and the password. */
  own: boolean
  admin: boolean
  enabled: boolean
  locked: boolean
  role_ids: number[]
  last_login_at: string | null
}

/** For the admins of a system: who may enter it, and with which roles. */
export function Users({ code = '' }: { code?: string }) {
  const at = `/systems/${code}`
  const load = useLoad(async () => {
    const [users, roles] = await Promise.all([api<{ items: User[] }>(`${at}/users`), api<{ items: Role[] }>(`${at}/roles`)])
    return { users: users.items, roles: roles.items }
  })
  const [query, setQuery] = useState('')
  const [role, setRole] = useState('')
  const [open, setOpen] = useState<number | 'new' | null>(null)
  const rolesOf = (u: User) => (u.admin ? t('users.everything') : list(load.data!.roles.filter((r) => u.role_ids.includes(r.id)).map((r) => r.name)) || t('users.noRoles'))
  const current = load.data?.users.find((u) => u.id === open)
  return (
    <>
      <PageHead title={t('users')} search={<Search label={t('admins.search')} value={query} onChange={setQuery} />}><Button onClick={() => setOpen('new')}>{t('users.add')}</Button></PageHead>
      <Loaded load={load}>
        {({ users, roles }) => {
          const shown = users.filter((u) => (!role || u.role_ids.includes(Number(role))) && contains(query, u.name, u.username, rolesOf(u)))
          return (
            <>
              {roles.length > 0 && roles.length <= 6 && (
                <Box mb="4"><Switcher label={t('roles')} value={role} onChange={setRole} choices={[{ value: '', label: t('admins.all') }, ...roles.map((r) => ({ value: String(r.id), label: r.name }))]} /></Box>
              )}
              {!shown.length ? (query || role ? <Text color="fg.muted">{t('noMatch')}</Text> : <Empty title={t('users.empty')} />) : (
              <Table columns="minmax(0, 6fr) minmax(0, 5fr) minmax(155px, 3fr)" heads={[t('name'), t('roles'), t('signedIn')]}>
                {shown.map((u) => (
                  <Row
                    key={u.id} mark={<Face name={u.name} off={!u.enabled} />} title={u.name} note={u.username} cells={[rolesOf(u), u.last_login_at ? time(u.last_login_at) : t('never')]} onOpen={() => setOpen(u.id)}
                    badge={<>{u.admin && <Tag tone="brand">{t('users.adminBadge')}</Tag>}{!u.own && !u.admin && <Tag>{t('users.sharedBadge')}</Tag>}{!u.enabled && <Tag tone="red">{t('disabled')}</Tag>}{u.locked && <Tag tone="orange">{t('locked')}</Tag>}</>}
                  />
                ))}
              </Table>
              )}
            </>
          )
        }}
      </Loaded>
      {open === 'new' && load.data && <NewUser at={at} roles={load.data.roles} onClose={() => setOpen(null)} onAdded={load.reload} />}
      {current && <Details key={current.id} at={at} user={current} roles={load.data!.roles} onClose={() => setOpen(null)} onChanged={load.reload} />}
    </>
  )
}

function PickRoles({ roles, value, onChange }: { roles: Role[]; value: number[]; onChange(v: number[]): void }) {
  return (
    <Box as="fieldset">
      <Text as="legend" fontWeight="medium" textStyle="sm" mb="2">{t('roles')}</Text>
      {roles.map((r) => <Tick key={r.id} checked={value.includes(r.id)} onChange={(on) => onChange(toggled(value, r.id, on))}>{r.name}</Tick>)}
      {!roles.length && <Text color="fg.muted">{t('users.rolesNone')}</Text>}
    </Box>
  )
}

function NewUser({ at, roles, onClose, onAdded }: { at: string; roles: Role[]; onClose(): void; onAdded(): void }) {
  const [join, setJoin] = useState<'new' | 'join'>('new')
  const [username, setUsername] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState(randomPassword)
  const [role_ids, setRoles] = useState<number[]>([])
  const [created, setCreated] = useState<string | null>(null)
  if (created)
    return (
      <Panel key="done" title={t('admins.created')} onClose={onClose} footer={<Button type="button" flex="1" onClick={onClose}>{t('done')}</Button>}>
        <HandOver text={t('users.resetDone')} username={created} password={password} />
      </Panel>
    )
  return (
    <Panel
      title={t('users.add')} submit={t('users.add')} onClose={onClose} draft={[name, username, role_ids]}
      onSubmit={async () => {
        const u = await api<User>(`${at}/users`, 'POST', join === 'join' ? { username, role_ids } : { username, name, password, role_ids })
        onAdded()
        if (join === 'new') return setCreated(u.username)
        notify(t('saved'))
        onClose()
      }}
    >
      <Switcher label={t('users.add')} value={join} onChange={setJoin} choices={[{ value: 'new', label: t('users.create') }, { value: 'join', label: t('users.join') }]} />
      {join === 'new' && <TextLine label={t('name')} value={name} onChange={setName} required />}
      <TextLine label={t('username')} hint={join === 'join' ? t('users.joinHint') : undefined} value={username} onChange={setUsername} required />
      {join === 'new' && <NewPassword value={password} onChange={setPassword} />}
      <PickRoles roles={roles} value={role_ids} onChange={setRoles} />
    </Panel>
  )
}

function Details({ at, user: u, roles, onClose, onChanged }: { at: string; user: User; roles: Role[]; onClose(): void; onChanged(): void }) {
  const [name, setName] = useState(u.name)
  const [role_ids, setRoles] = useState(u.role_ids)
  const path = `${at}/users/${u.id}`
  const patch = (body: object) => api(path, 'PATCH', body).then(onChanged)
  const save = async (body: object) => {
    await patch(body)
    notify(t('saved'))
    onClose()
  }
  const about = <Account username={u.username} at={u.last_login_at} />
  if (u.admin) return <Panel title={u.name} onClose={onClose}>{about}<Text>{t('users.adminNote')}</Text></Panel>
  return (
    <Panel
      title={u.name} onClose={onClose} onSubmit={() => save(u.own ? { name, role_ids } : { role_ids })} draft={[name, [...role_ids].sort()]}
      footer={
        <>
          {u.enabled ? <ConfirmHere label={t('users.disable')} text={t('users.disableBody', { name: u.name })} danger run={() => save({ enabled: false })} /> : <Button type="button" variant="outline" onClick={() => void save({ enabled: true }).catch((e) => notify(errorText(e), 'error'))}>{t('users.enable')}</Button>}
          <ConfirmHere
            label={t('users.remove')} text={t('users.removeBody', { name: u.name })} danger
            run={async () => {
              await api(path, 'DELETE')
              onClose()
              onChanged()
            }}
          />
        </>
      }
    >
      {about}
      <PickRoles roles={roles} value={role_ids} onChange={setRoles} />
      {u.own ? (
        <>
          <TextLine label={t('name')} value={name} onChange={setName} required />
          <ResetPassword username={u.username} name={u.name} run={(password) => patch({ password })} />
        </>
      ) : <Text color="fg.muted">{t('users.sharedNote')}</Text>}
    </Panel>
  )
}
