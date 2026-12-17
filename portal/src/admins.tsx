import { Box, Button, Flex, HStack, RadioCard, Stack, Text } from '@chakra-ui/react'
import { useState } from 'react'
import { api, type Me } from './api'
import { t, time } from './i18n'
import { Mark } from './mark'
import { contains } from './route'
import type { System } from './systems'
import { Confirm, Face, FormError, HandOver, Line, Loaded, NewPassword, notify, PageHead, Panel, randomPassword, Row, Rows, Search, Switcher, Tag, TextLine, Tick, toggled, useLoad } from './ui'

interface Admin {
  id: number
  username: string
  name: string
  top: boolean
  enabled: boolean
  locked: boolean
  last_login_at: string | null
  systems: { system: string; admin: boolean }[]
}
type Kind = 'top' | 'system' | 'shared'
const kindOf = (a: Admin): Kind => (a.top ? 'top' : a.systems.some((s) => s.admin) ? 'system' : 'shared')

/** For the top level: the accounts it makes. The users of the systems are theirs, and are not here. */
export function Admins({ me }: { me?: Me }) {
  const load = useLoad(async () => {
    const [admins, systems] = await Promise.all([api<{ items: Admin[] }>('/admins'), api<{ items: System[] }>('/systems')])
    return { admins: admins.items, systems: systems.items }
  })
  const [kind, setKind] = useState<Kind | 'all'>('all')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<number | 'new' | null>(null)
  const current = load.data?.admins.find((a) => a.id === open)
  return (
    <>
      <PageHead title={t('admins')}><Button size="lg" onClick={() => setOpen('new')}>{t('admins.new')}</Button></PageHead>
      <Loaded load={load}>
        {({ admins, systems }) => {
          const shown = admins.filter((a) => (kind === 'all' || kindOf(a) === kind) && contains(query, a.name, a.username, ...systems.filter((s) => a.systems.some((x) => x.system === s.code)).map((s) => s.name)))
          return (
            <>
              <Flex gap="3" justify="space-between" wrap="wrap" mb="5">
                <Switcher label={t('admins')} value={kind} onChange={setKind} choices={[{ value: 'all', label: t('admins.all') }, { value: 'top', label: t('admins.top') }, { value: 'system', label: t('admins.system') }, { value: 'shared', label: t('admins.shared') }]} />
                <Search label={t('admins.search')} value={query} onChange={setQuery} />
              </Flex>
              {!shown.length && <Text color="fg.muted">{t('noMatch')}</Text>}
              <Rows>
                {shown.map((a) => (
                  <Row
                    key={a.id} mark={<Face name={a.name} off={!a.enabled} />} title={a.name} note={a.username} side={<Where admin={a} systems={systems} />} onOpen={() => setOpen(a.id)}
                    badge={<>{String(a.id) === me?.id && <Tag tone="brand">{t('admins.you')}</Tag>}{!a.enabled && <Tag tone="red">{t('disabled')}</Tag>}{a.locked && <Tag tone="orange">{t('locked')}</Tag>}</>}
                  />
                ))}
              </Rows>
            </>
          )
        }}
      </Loaded>
      {open === 'new' && load.data && <NewAdmin systems={load.data.systems} onClose={() => setOpen(null)} onAdded={load.reload} />}
      {current && <Details key={current.id} admin={current} systems={load.data!.systems} self={String(current.id) === me?.id} onClose={() => setOpen(null)} onChanged={load.reload} />}
    </>
  )
}

/** The systems an account runs, then those it only enters. */
function Where({ admin, systems }: { admin: Admin; systems: System[] }) {
  if (admin.top) return t('admins.topOne')
  if (!admin.systems.length) return t('admins.nowhere')
  const of = (runs: boolean) => systems.filter((s) => admin.systems.some((x) => x.system === s.code && x.admin === runs))
  return (
    <Flex gap="4" rowGap="1.5" wrap="wrap">
      {([['admins.runs', of(true)], ['admins.enters', of(false)]] as const).map(([label, items]) => !!items.length && (
        <HStack key={label} gap="2" rowGap="1.5" wrap="wrap">
          {t(label)}
          {items.map((s) => <HStack key={s.code} gap="1.5" color="fg"><Mark {...s} size={20} />{s.name}</HStack>)}
        </HStack>
      ))}
    </Flex>
  )
}

function PickSystems({ systems, value, onChange, hint }: { systems: System[]; value: string[]; onChange(v: string[]): void; hint?: string }) {
  return (
    <Box as="fieldset">
      <Text as="legend" fontWeight="medium" textStyle="sm" mb="1.5">{t('admins.adminOf')}</Text>
      {systems.map((s) => <Tick key={s.code} checked={value.includes(s.code)} onChange={(on) => onChange(toggled(value, s.code, on))}><HStack gap="2"><Mark {...s} size={22} />{s.name}</HStack></Tick>)}
      {!systems.length && <Text color="fg.muted">{t('systems.empty')}</Text>}
      {hint && <Text color="fg.muted" textStyle="xs" mt="1">{hint}</Text>}
    </Box>
  )
}

function NewAdmin({ systems, onClose, onAdded }: { systems: System[]; onClose(): void; onAdded(): void }) {
  const [kind, setKind] = useState<Kind>('system')
  const [username, setUsername] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState(randomPassword)
  const [runs, setRuns] = useState<string[]>([])
  const [created, setCreated] = useState<string | null>(null)
  if (created)
    return (
      <Panel title={t('admins.created')} onClose={onClose} footer={<Button size="lg" type="button" flex="1" onClick={onClose}>{t('done')}</Button>}>
        <HandOver text={t('users.resetDone')} username={created} password={password} />
      </Panel>
    )
  return (
    <Panel
      title={t('admins.new')} submit={t('admins.new')} onClose={onClose}
      onSubmit={async () => {
        if (kind === 'system' && !runs.length) throw new FormError(t('admins.pick'))
        setCreated((await api<Admin>('/admins', 'POST', { username, name, password, top: kind === 'top', admin_of: kind === 'system' ? runs : [] })).username)
        onAdded()
      }}
    >
      <RadioCard.Root value={kind} onValueChange={(e) => setKind(e.value as Kind)} aria-label={t('admins.new')}>
        <Stack gap="2" w="full">
          {(['system', 'shared', 'top'] as const).map((k) => (
            <RadioCard.Item key={k} value={k}>
              <RadioCard.ItemHiddenInput />
              <RadioCard.ItemControl>
                <RadioCard.ItemContent>
                  <RadioCard.ItemText>{t(`admins.${k}One`)}</RadioCard.ItemText>
                  <RadioCard.ItemDescription>{t(`admins.${k}Hint`)}</RadioCard.ItemDescription>
                </RadioCard.ItemContent>
                <RadioCard.ItemIndicator />
              </RadioCard.ItemControl>
            </RadioCard.Item>
          ))}
        </Stack>
      </RadioCard.Root>
      {kind === 'system' && <PickSystems systems={systems} value={runs} onChange={setRuns} />}
      <TextLine label={t('name')} value={name} onChange={setName} required />
      <TextLine label={t('username')} value={username} onChange={setUsername} required />
      <NewPassword value={password} onChange={setPassword} />
    </Panel>
  )
}

function Details({ admin: a, systems, self, onClose, onChanged }: { admin: Admin; systems: System[]; self: boolean; onClose(): void; onChanged(): void }) {
  const [name, setName] = useState(a.name)
  const [runs, setRuns] = useState(a.systems.filter((s) => s.admin).map((s) => s.system))
  const patch = async (body: object) => {
    await api(`/admins/${a.id}`, 'PATCH', body)
    onChanged()
    notify(t('saved'))
  }
  return (
    <Panel
      title={a.name} onClose={onClose} onSubmit={() => patch(a.top ? { name } : { name, admin_of: runs })}
      footer={!self && (a.enabled ? <Confirm label={t('users.disable')} text={t('users.disableBody', { name: a.name })} danger run={() => patch({ enabled: false })} /> : <Button type="button" variant="outline" onClick={() => void patch({ enabled: true }).catch(() => notify(t('err.unknown'), 'error'))}>{t('users.enable')}</Button>)}
    >
      <Text color="fg.muted">{a.username}, {a.last_login_at ? t('lastLogin', { at: time(a.last_login_at) }) : t('never')}</Text>
      <TextLine label={t('name')} value={name} onChange={setName} required />
      {!a.top && <PickSystems systems={systems} value={runs} onChange={setRuns} hint={t('admins.adminOfHint')} />}
      {!self && <ResetPassword username={a.username} name={a.name} run={(password) => patch({ password })} />}
    </Panel>
  )
}

export function ResetPassword({ username, name, run }: { username: string; name: string; run(password: string): Promise<unknown> }) {
  const [password, setPassword] = useState(randomPassword)
  const [done, setDone] = useState('')
  return (
    <Line label={t('password')}>
      {done ? <HandOver text={t('users.resetDone')} username={username} password={done} /> : (
        <Confirm label={t('users.reset')} text={t('users.resetBody', { name })} run={async () => { await run(password); setDone(password) }}>
          <NewPassword value={password} onChange={setPassword} />
        </Confirm>
      )}
    </Line>
  )
}
