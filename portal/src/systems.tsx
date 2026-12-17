import { Box, Button, Center, Flex, Grid, HStack, Stack, Status, Text } from '@chakra-ui/react'
import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { errorText, list, maybe, t } from './i18n'
import { colorOf, ICONS, Mark } from './mark'
import { byGroup, contains } from './route'
import { Confirm, Empty, HandOver, Line, Loaded, NewPassword, notify, PageHead, Panel, randomPassword, Row, Rows, Search, TextLine, useLoad } from './ui'

export interface System {
  code: string
  name: string
  group: string
  icon: string
  color: number
  web_url: string
  api_url: string
  sort: number
  enabled: boolean
  admins: string[]
  users: number
}
interface Trouble { code: string; url: string; detail: string }
interface Check { web: Trouble | null; api: Trouble | null; pages: number; perms: number; unknown_perms: string[] }

/** For the top level: every system, whether it answers, and where it is. */
export function Systems() {
  const load = useLoad(() => api<{ items: System[] }>('/systems'))
  const [open, setOpen] = useState<string | 'new' | null>(null)
  const [query, setQuery] = useState('')
  const [checks, setChecks] = useState<Record<string, Check | 'busy' | 'failed'>>({})
  const check = useCallback((code: string) => {
    setChecks((c) => ({ ...c, [code]: 'busy' }))
    api<Check>(`/systems/${code}/check`, 'POST').then((r) => setChecks((c) => ({ ...c, [code]: r })), () => setChecks((c) => ({ ...c, [code]: 'failed' })))
  }, [])
  const items = load.data?.items
  useEffect(() => items?.forEach((s) => s.enabled && check(s.code)), [items, check])

  const shown = items?.filter((s) => contains(query, s.name, s.code, s.group, ...s.admins)) ?? []
  const parts = byGroup(shown)
  const current = items?.find((s) => s.code === open)
  return (
    <>
      <PageHead title={t('systems')}>{!!items?.length && <Button size="lg" onClick={() => setOpen('new')}>{t('systems.new')}</Button>}</PageHead>
      <Loaded load={load}>
        {({ items }) =>
          !items.length ? (
            <Empty title={t('systems.empty')} text={t('systems.emptyDesc')}><Button size="lg" onClick={() => setOpen('new')}>{t('systems.new')}</Button></Empty>
          ) : (
            <Stack gap="7">
              {items.length > 8 && <Search label={t('nav.search')} value={query} onChange={setQuery} />}
              {!shown.length && <Text color="fg.muted">{t('noMatch')}</Text>}
              {parts.map((part) => (
                <Box key={part.name}>
                  {(parts.length > 1 || part.name) && <Text color="fg.muted" fontWeight="medium" mb="2" px={{ md: '3' }}>{part.name || t('nav.other')}</Text>}
                  <Rows>
                    {part.items.map((s) => (
                      <Row key={s.code} mark={<Mark {...s} size={44} />} title={s.name} note={s.code} onOpen={() => setOpen(s.code)} side={<Flex gap="4"><Box w="170px" flexShrink={0}><Health system={s} check={checks[s.code]} /></Box><Text truncate>{list(s.admins)}</Text></Flex>} />
                    ))}
                  </Rows>
                </Box>
              ))}
            </Stack>
          )
        }
      </Loaded>
      {open === 'new' && <NewSystem groups={groupsOf(items)} onClose={() => setOpen(null)} onAdded={load.reload} />}
      {current && <Details key={current.code} system={current} groups={groupsOf(items)} check={checks[current.code]} recheck={() => check(current.code)} onClose={() => setOpen(null)} onChanged={load.reload} />}
    </>
  )
}

const groupsOf = (items: System[] = []) => [...new Set(items.map((s) => s.group).filter(Boolean))]
const healthy = (c: Check) => !c.web && !c.api && !c.unknown_perms.length

function Health({ system, check }: { system: System; check?: Check | 'busy' | 'failed' }) {
  const [tone, text] = !system.enabled ? ['gray', t('systems.off')]
    : !check || check === 'busy' ? ['gray', t('systems.checking')]
    : check === 'failed' ? ['orange', t('err.unknown')]
    : healthy(check) ? ['green', t('systems.ok')]
    : ['red', check.web ? maybe(`problem.web.${check.web.code}`) : check.api ? maybe(`problem.api.${check.api.code}`) : t('systems.bad')]
  return <Status.Root colorPalette={tone} gap="2.5"><Status.Indicator />{text}</Status.Root>
}

// ---- the fields both forms share ----

type Fields = Pick<System, 'name' | 'group' | 'icon' | 'web_url' | 'api_url' | 'sort'>

function SystemFields({ color, value: v, onChange, groups }: { color: string; value: Fields; onChange(v: Fields): void; groups: string[] }) {
  const set = (k: keyof Fields) => (x: string) => onChange({ ...v, [k]: x })
  return (
    <>
      <TextLine label={t('systems.web')} hint={t('systems.webHint')} value={v.web_url} onChange={set('web_url')} required placeholder="http://" />
      <TextLine label={t('systems.api')} hint={t('systems.apiHint')} value={v.api_url} onChange={set('api_url')} placeholder="http://" />
      <Line label={t('systems.icon')}>
        <Grid role="radiogroup" aria-label={t('systems.icon')} templateColumns="repeat(auto-fill, 42px)" gap="1" w="full">
          {Object.entries(ICONS).map(([name, I]) => (
            <Center
              key={name} as="button" {...{ type: 'button' }} role="radio" aria-checked={v.icon === name} aria-label={name} title={name} boxSize="42px" borderRadius="lg" cursor="pointer" color="fg.muted" _hover={{ bg: 'bg.muted' }}
              onClick={() => onChange({ ...v, icon: v.icon === name ? '' : name })} style={v.icon === name ? { background: color, color: 'white' } : undefined}
            >
              <I size={20} strokeWidth={1.8} />
            </Center>
          ))}
        </Grid>
      </Line>
      <HStack gap="4" align="flex-start">
        <TextLine label={t('systems.group')} hint={t('systems.groupHint')} value={v.group} onChange={set('group')} list="admingate-groups" />
        <Box w="130px" flexShrink={0}><TextLine label={t('systems.sort')} hint={t('systems.sortHint')} type="number" value={String(v.sort)} onChange={(x) => onChange({ ...v, sort: Number(x) || 0 })} /></Box>
      </HStack>
      <datalist id="admingate-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
    </>
  )
}

function NewSystem({ groups, onClose, onAdded }: { groups: string[]; onClose(): void; onAdded(): void }) {
  const [code, setCode] = useState('')
  const [fields, setFields] = useState<Fields>({ name: '', group: '', icon: '', web_url: '', api_url: '', sort: 0 })
  const [password, setPassword] = useState(randomPassword)
  const [added, setAdded] = useState<{ admin: string } | null>(null)
  if (added)
    return (
      <Panel title={t('systems.added', { name: fields.name })} onClose={onClose} footer={<Button size="lg" type="button" flex="1" onClick={onClose}>{t('done')}</Button>}>
        <HandOver text={t('systems.handOver')} username={added.admin} password={password} />
      </Panel>
    )
  return (
    <Panel
      title={t('systems.new')} submit={t('systems.new')} onClose={onClose}
      onSubmit={async () => {
        setAdded(await api<{ admin: string }>('/systems', 'POST', { ...fields, code, admin_password: password }))
        onAdded()
      }}
    >
      <TextLine label={t('field.name')} value={fields.name} onChange={(name) => setFields({ ...fields, name })} required />
      <TextLine label={t('systems.code')} hint={t('systems.codeHint', { code: code || 'orders' })} value={code} onChange={(v) => setCode(v.toLowerCase())} required />
      <SystemFields color="var(--chakra-colors-brand-500)" value={fields} onChange={setFields} groups={groups} />
      <NewPassword label={t('systems.adminPassword')} hint={t('systems.adminHint', { user: `${code || 'orders'}-admin` })} value={password} onChange={setPassword} />
    </Panel>
  )
}

function Details({ system: s, groups, check, recheck, onClose, onChanged }: { system: System; groups: string[]; check?: Check | 'busy' | 'failed'; recheck(): void; onClose(): void; onChanged(): void }) {
  const [fields, setFields] = useState<Fields>(s)
  const patch = async (body: object) => {
    await api(`/systems/${s.code}`, 'PATCH', body)
    onChanged()
    notify(t('saved'))
  }
  return (
    <Panel
      title={<HStack gap="3"><Mark {...s} size={40} />{s.name}</HStack>} onClose={onClose}
      onSubmit={async () => {
        const { name, group, icon, web_url, api_url, sort } = fields
        await patch({ name, group, icon, web_url, api_url, sort })
      }}
      footer={
        s.enabled ? (
          <Confirm label={t('systems.disable')} text={t('systems.disableBody', { name: s.name })} danger run={() => patch({ enabled: false })} />
        ) : (
          <>
            <Button type="button" variant="outline" onClick={() => void patch({ enabled: true }).catch((e) => notify(errorText(e), 'error'))}>{t('systems.enable')}</Button>
            <Confirm
              label={t('systems.delete')} text={t('systems.deleteBody', { name: s.name })} danger
              run={async () => {
                await api(`/systems/${s.code}`, 'DELETE')
                onClose()
                onChanged()
              }}
            />
          </>
        )
      }
    >
      <Box bg="bg.subtle" borderRadius="lg" p="5">
        <Stack gap="3">
          {!s.enabled || !check || check === 'busy' || check === 'failed' ? <Health system={s} check={check} /> : (
            <>
              <Side side="web" trouble={check.web} ok={t('systems.webOk', { n: check.pages })} />
              <Side side="api" trouble={check.api} ok={s.api_url ? t('systems.apiOk', { n: check.perms }) : t('systems.noBackend')} />
              {!!check.unknown_perms.length && <Text color="fg.warning" textStyle="sm">{t('systems.unknownPerms', { list: list(check.unknown_perms) })}</Text>}
            </>
          )}
          <Text color="fg.muted" textStyle="sm">{t('systems.admins', { list: list(s.admins) || t('none'), n: s.users })}</Text>
          {s.enabled && <Button type="button" size="sm" variant="outline" bg="white" alignSelf="flex-start" loading={check === 'busy'} onClick={recheck}>{t('systems.recheck')}</Button>}
        </Stack>
      </Box>
      <TextLine label={t('field.name')} value={fields.name} onChange={(name) => setFields({ ...fields, name })} required />
      <SystemFields color={colorOf(s.color)} value={fields} onChange={setFields} groups={groups} />
    </Panel>
  )
}

function Side({ side, trouble, ok }: { side: 'web' | 'api'; trouble: Trouble | null; ok: string }) {
  if (!trouble) return <Status.Root colorPalette="green" gap="2.5"><Status.Indicator />{ok}</Status.Root>
  return (
    <Box>
      <Status.Root colorPalette="red" gap="2.5"><Status.Indicator />{maybe(`problem.${side}.${trouble.code}`) ?? trouble.code}</Status.Root>
      <Text color="fg.muted" textStyle="sm" ms="5" wordBreak="break-all">{trouble.url}<br />{trouble.detail}</Text>
    </Box>
  )
}
