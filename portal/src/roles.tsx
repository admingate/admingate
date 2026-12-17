import { Box, Button, Center, Stack, Text } from '@chakra-ui/react'
import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { api } from './api'
import { list, t } from './i18n'
import { contains } from './route'
import { Confirm, Empty, Loaded, notify, PageHead, Panel, Problem, Row, Rows, Search, TextLine, Tick, toggled, useLoad } from './ui'

export interface Role {
  id: number
  name: string
  perms: string[]
  users: number
}
interface Perm { code: string; name: string }

/** For the admins of a system: its roles, and what each may do. */
export function Roles({ code = '' }: { code?: string }) {
  const at = `/systems/${code}`
  const load = useLoad(async () => {
    const [roles, perms] = await Promise.all([api<{ items: Role[] }>(`${at}/roles`), api<{ items: Perm[]; problem: unknown }>(`${at}/perms`)])
    return { roles: roles.items, perms: perms.items, stale: !!perms.problem }
  })
  const [open, setOpen] = useState<number | 'new' | null>(null)
  const current = open === 'new' ? { id: 0, name: '', perms: [], users: 0 } : load.data?.roles.find((r) => r.id === open)
  const summary = (r: Role) => {
    const names = r.perms.map((c) => load.data!.perms.find((p) => p.code === c)?.name ?? c)
    return names.length > 4 ? t('roles.count', { n: names.length }) : list(names) || t('none')
  }
  return (
    <>
      <PageHead title={t('roles')}>{!!load.data?.roles.length && <Button size="lg" onClick={() => setOpen('new')}>{t('roles.new')}</Button>}</PageHead>
      <Loaded load={load}>
        {({ roles, stale }) => (
          <Stack gap="5">
            {stale && <Problem text={t('roles.stale')} retry={load.reload} />}
            {!roles.length && <Empty title={t('roles.empty')} text={t('roles.emptyDesc')}><Button size="lg" onClick={() => setOpen('new')}>{t('roles.new')}</Button></Empty>}
            <Rows>
              {roles.map((r) => (
                <Row key={r.id} mark={<Center boxSize="10" borderRadius="full" bg="bg.muted" color="fg.muted" flexShrink={0}><ShieldCheck size={20} strokeWidth={1.8} /></Center>} title={r.name} note={t('roles.users', { n: r.users })} side={summary(r)} onOpen={() => setOpen(r.id)} />
              ))}
            </Rows>
          </Stack>
        )}
      </Loaded>
      {current && load.data && <Details key={current.id} at={at} role={current} perms={load.data.perms} onClose={() => setOpen(null)} onChanged={load.reload} />}
    </>
  )
}

function Details({ at, role: r, perms, onClose, onChanged }: { at: string; role: Role; perms: Perm[]; onClose(): void; onChanged(): void }) {
  const [name, setName] = useState(r.name)
  const [chosen, setChosen] = useState(r.perms)
  const [query, setQuery] = useState('')
  const gone = r.perms.filter((c) => !perms.some((p) => p.code === c))
  return (
    <Panel
      title={r.id ? r.name : t('roles.new')} submit={r.id ? undefined : t('roles.new')} onClose={onClose}
      onSubmit={async () => {
        await api(`${at}/roles${r.id ? `/${r.id}` : ''}`, r.id ? 'PATCH' : 'POST', { name, perms: chosen })
        notify(t('saved'))
        onChanged()
        onClose()
      }}
      footer={!!r.id && (
        <Confirm
          label={t('roles.delete')} text={t('roles.deleteBody', { name: r.name })} danger
          run={async () => {
            await api(`${at}/roles/${r.id}`, 'DELETE')
            onClose()
            onChanged()
          }}
        />
      )}
    >
      <TextLine label={t('roles.name')} value={name} onChange={setName} required />
      <Box as="fieldset">
        <Text as="legend" fontWeight="medium" textStyle="sm" mb="1.5">{t('roles.perms')}</Text>
        {perms.length > 12 && <Box mb="3"><Search label={t('roles.search')} value={query} onChange={setQuery} /></Box>}
        {!perms.length && <Text color="fg.muted">{t('roles.noPerms')}</Text>}
        {perms.filter((p) => contains(query, p.name, p.code)).map((p) => (
          <Tick key={p.code} checked={chosen.includes(p.code)} onChange={(on) => setChosen(toggled(chosen, p.code, on))} note={p.code}>{p.name}</Tick>
        ))}
        {gone.map((c) => <Tick key={c} checked={chosen.includes(c)} onChange={(on) => setChosen(toggled(chosen, c, on))} note={t('roles.gone')}>{c}</Tick>)}
      </Box>
    </Panel>
  )
}
