import { Box, Button, Center, Grid, HStack, IconButton, NativeSelect, Stack, Status, Text } from '@chakra-ui/react'
import { Pencil } from 'lucide-react'
import { Fragment, useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { errorText, list, maybe, t } from './i18n'
import { colorOf, ICONS, Mark } from './mark'
import { contains } from './route'
import { Confirm, Empty, FormError, HandOver, Line, Loaded, NewPassword, notify, PageHead, Panel, PartName, randomPassword, Row, Search, Table, TextLine, useLoad } from './ui'

export interface System {
  code: string
  name: string
  /** Its id; null = in none. */
  project: number | null
  project_name: string
  icon: string
  color: number
  web_url: string
  api_url: string
  sort: number
  enabled: boolean
  admins: string[]
  users: number
}
interface Project { id: number; name: string; sort: number }
interface Trouble { code: string; url: string; detail: string }
interface Check { web: Trouble | null; api: Trouble | null; pages: number; perms: number; unknown_perms: string[] }

/** For the top level: every system, project by project, whether it answers, and where it is. */
export function Systems() {
  const load = useLoad(() => api<{ items: System[]; projects: Project[] }>('/systems'))
  const [open, setOpen] = useState<string | 'new' | null>(null)
  const [project, setProject] = useState<Project | 'new' | null>(null)
  const [query, setQuery] = useState('')
  const [checks, setChecks] = useState<Record<string, Check | 'busy' | 'failed'>>({})
  const check = useCallback((code: string) => {
    setChecks((c) => ({ ...c, [code]: 'busy' }))
    api<Check>(`/systems/${code}/check`, 'POST').then((r) => setChecks((c) => ({ ...c, [code]: r })), () => setChecks((c) => ({ ...c, [code]: 'failed' })))
  }, [])
  const items = load.data?.items
  useEffect(() => items?.forEach((s) => s.enabled && check(s.code)), [items, check])

  const projects = load.data?.projects ?? []
  const shown = items?.filter((s) => contains(query, s.name, s.code, s.project_name, ...s.admins)) ?? []
  // Every project, also one with no system yet, in the order the server gives; then the systems in none.
  const parts: { project?: Project; items: System[] }[] = [
    ...projects.map((p) => ({ project: p, items: shown.filter((s) => s.project === p.id) })).filter((part) => part.items.length || !query.trim()),
  ]
  const loose = shown.filter((s) => s.project === null)
  if (loose.length) parts.push({ items: loose })
  const current = items?.find((s) => s.code === open)
  return (
    <>
      <PageHead title={t('systems')} search={!!items && items.length > 8 && <Search label={t('nav.search')} value={query} onChange={setQuery} />}>
        {!!items?.length && <Button variant="outline" onClick={() => setProject('new')}>{t('projects.new')}</Button>}
        {!!items?.length && <Button onClick={() => setOpen('new')}>{t('systems.new')}</Button>}
      </PageHead>
      <Loaded load={load}>
        {({ items }) =>
          !items.length ? (
            <Empty title={t('systems.empty')} text={t('systems.emptyDesc')}><Button size="lg" onClick={() => setOpen('new')}>{t('systems.new')}</Button></Empty>
          ) : (
            !parts.length ? <Text color="fg.muted">{t('noMatch')}</Text> : (
              <Table columns="minmax(0, 5fr) minmax(0, 3fr) minmax(0, 5fr)" heads={[t('systems'), t('status'), t('admins')]}>
                {parts.map((part) => (
                  <Fragment key={part.project?.id ?? 0}>
                    {part.project ? (
                      <PartName>
                        <HStack gap="1">
                          {part.project.name}
                          <IconButton size="2xs" variant="ghost" colorPalette="gray" aria-label={t('projects.edit', { name: part.project.name })} title={t('projects.edit', { name: part.project.name })} onClick={() => setProject(part.project!)}><Pencil /></IconButton>
                        </HStack>
                      </PartName>
                    ) : projects.length > 0 && <PartName>{t('projects.none')}</PartName>}
                    {!part.items.length && <Box as="li" px={{ base: '4', md: '5' }} pb="4" color="fg.subtle" textStyle="sm">{t('projects.empty')}</Box>}
                    {part.items.map((s) => (
                      <Row key={s.code} mark={<Mark {...s} />} title={s.name} note={s.code} onOpen={() => setOpen(s.code)} cells={[<Health system={s} check={checks[s.code]} />, list(s.admins)]} />
                    ))}
                  </Fragment>
                ))}
              </Table>
            )
          )
        }
      </Loaded>
      {open === 'new' && <NewSystem projects={projects} onClose={() => setOpen(null)} onAdded={load.reload} />}
      {current && <Details key={current.code} system={current} projects={projects} check={checks[current.code]} recheck={() => check(current.code)} onClose={() => setOpen(null)} onChanged={load.reload} />}
      {project && <ProjectPanel key={project === 'new' ? 0 : project.id} project={project === 'new' ? undefined : project} used={project !== 'new' && !!items?.some((s) => s.project === project.id)} onClose={() => setProject(null)} onChanged={load.reload} />}
    </>
  )
}

function ProjectPanel({ project, used, onClose, onChanged }: { project?: Project; used: boolean; onClose(): void; onChanged(): void }) {
  const [name, setName] = useState(project?.name ?? '')
  const [sort, setSort] = useState(project?.sort ?? 0)
  return (
    <Panel
      title={project ? t('projects.edit', { name: project.name }) : t('projects.new')} submit={project ? undefined : t('projects.new')} onClose={onClose}
      onSubmit={async () => {
        await api(project ? `/projects/${project.id}` : '/projects', project ? 'PATCH' : 'POST', { name, sort })
        onChanged()
        onClose()
        notify(t('saved'))
      }}
      footer={project && (
        <Confirm
          label={t('systems.delete')} text={t('projects.deleteBody', { name: project.name })} danger
          run={async () => {
            if (used) throw new FormError(t('err.not_empty'))
            await api(`/projects/${project.id}`, 'DELETE')
            onClose()
            onChanged()
          }}
        />
      )}
    >
      <Text color="fg.muted">{t('projects.desc')}</Text>
      <TextLine label={t('field.name')} value={name} onChange={setName} required />
      <Box w="130px"><TextLine label={t('systems.sort')} hint={t('systems.sortHint')} type="number" value={String(sort)} onChange={(x) => setSort(Number(x) || 0)} /></Box>
    </Panel>
  )
}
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

type Fields = Pick<System, 'name' | 'project' | 'icon' | 'web_url' | 'api_url' | 'sort'>
const fieldsOf = ({ name, project, icon, web_url, api_url, sort }: Fields) => ({ name, project: project ?? 0, icon, web_url, api_url, sort })

function SystemFields({ color, value: v, onChange, projects }: { color: string; value: Fields; onChange(v: Fields): void; projects: Project[] }) {
  const set = (k: keyof Fields) => (x: string) => onChange({ ...v, [k]: x })
  return (
    <>
      <HStack gap="4" align="flex-start">
        <Line label={t('systems.project')} hint={projects.length ? t('systems.projectHint') : t('systems.noProjects')}>
          <NativeSelect.Root size="lg" disabled={!projects.length}>
            <NativeSelect.Field value={v.project ?? 0} onChange={(e) => onChange({ ...v, project: Number(e.target.value) || null })}>
              <option value={0}>{t('projects.none')}</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </Line>
        <Box w="130px" flexShrink={0}><TextLine label={t('systems.sort')} hint={t('systems.sortHint')} type="number" value={String(v.sort)} onChange={(x) => onChange({ ...v, sort: Number(x) || 0 })} /></Box>
      </HStack>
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
    </>
  )
}

function NewSystem({ projects, onClose, onAdded }: { projects: Project[]; onClose(): void; onAdded(): void }) {
  const [code, setCode] = useState('')
  const [fields, setFields] = useState<Fields>({ name: '', project: projects.length === 1 ? projects[0]!.id : null, icon: '', web_url: '', api_url: '', sort: 0 })
  const [password, setPassword] = useState(randomPassword)
  const [added, setAdded] = useState<{ admin: string } | null>(null)
  if (added)
    return (
      <Panel title={t('systems.added', { name: fields.name })} onClose={onClose} footer={<Button type="button" flex="1" onClick={onClose}>{t('done')}</Button>}>
        <HandOver text={t('systems.handOver')} username={added.admin} password={password} />
      </Panel>
    )
  return (
    <Panel
      title={t('systems.new')} submit={t('systems.new')} onClose={onClose}
      onSubmit={async () => {
        setAdded(await api<{ admin: string }>('/systems', 'POST', { ...fieldsOf(fields), code, admin_password: password }))
        onAdded()
      }}
    >
      <TextLine label={t('field.name')} value={fields.name} onChange={(name) => setFields({ ...fields, name })} required />
      <TextLine label={t('systems.code')} hint={t('systems.codeHint', { code: code || 'orders' })} value={code} onChange={(v) => setCode(v.toLowerCase())} required />
      <SystemFields color="var(--chakra-colors-brand-500)" value={fields} onChange={setFields} projects={projects} />
      <NewPassword label={t('systems.adminPassword')} hint={t('systems.adminHint', { user: `${code || 'orders'}-admin` })} value={password} onChange={setPassword} />
    </Panel>
  )
}

function Details({ system: s, projects, check, recheck, onClose, onChanged }: { system: System; projects: Project[]; check?: Check | 'busy' | 'failed'; recheck(): void; onClose(): void; onChanged(): void }) {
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
        await patch(fieldsOf(fields))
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
      <SystemFields color={colorOf(s.color)} value={fields} onChange={setFields} projects={projects} />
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
