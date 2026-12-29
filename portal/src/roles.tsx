import { Box, Button, Checkbox, Flex, Stack, Text } from '@chakra-ui/react'
import { useState } from 'react'
import { api } from './api'
import { list, t } from './i18n'
import { contains } from './route'
import { Confirm, Empty, Loaded, notify, PageHead, Panel, Problem, Row, Search, Table, TextLine, Tick, toggled, useLoad } from './ui'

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
      <PageHead title={t('roles')}>{!!load.data?.roles.length && <Button onClick={() => setOpen('new')}>{t('roles.new')}</Button>}</PageHead>
      <Loaded load={load}>
        {({ roles, stale }) => (
          <Stack gap="5">
            {stale && <Problem text={t('roles.stale')} retry={load.reload} />}
            {!roles.length ? <Empty title={t('roles.empty')} text={t('roles.emptyDesc')}><Button size="lg" onClick={() => setOpen('new')}>{t('roles.new')}</Button></Empty> : (
            <Table columns="minmax(0, 5fr) minmax(0, 6fr) minmax(0, 3fr)" heads={[t('roles.name'), t('roles.perms'), t('users')]}>
              {roles.map((r) => (
                <Row key={r.id} title={r.name} cells={[summary(r), t('roles.users', { n: r.users })]} onOpen={() => setOpen(r.id)} />
              ))}
            </Table>
            )}
          </Stack>
        )}
      </Loaded>
      {current && load.data && <Details key={current.id} at={at} role={current} perms={load.data.perms} onClose={() => setOpen(null)} onChanged={load.reload} />}
    </>
  )
}

/** Permissions by what comes first in their codes, 'order' of 'order:view'; a few stay in one list. */
function partsOf(perms: Perm[], many: boolean): [string, Perm[]][] {
  const parts = new Map<string, Perm[]>()
  for (const p of perms) {
    const part = many ? p.code.split(/[:./]/)[0]! : ''
    parts.set(part, [...(parts.get(part) ?? []), p])
  }
  return [...parts]
}

/** The heading of a part takes or leaves all of it. */
function Part({ name, codes, chosen, onChange }: { name: string; codes: string[]; chosen: string[]; onChange(v: string[]): void }) {
  const n = codes.filter((c) => chosen.includes(c)).length
  const all = n === codes.length
  return (
    <Checkbox.Root
      checked={all || (n > 0 && 'indeterminate')} onCheckedChange={() => onChange(all ? chosen.filter((c) => !codes.includes(c)) : [...new Set([...chosen, ...codes])])}
      display="flex" minH={{ base: '11', md: '9' }} px="2" mx="-2" bg="bg.subtle" borderRadius="md"
    >
      <Checkbox.HiddenInput aria-label={t('roles.all', { name })} />
      <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
      <Checkbox.Label asChild><Flex flex="1" justify="space-between" fontWeight="medium"><span>{name}</span><Text as="span" color="fg.muted" fontWeight="normal">{n}/{codes.length}</Text></Flex></Checkbox.Label>
    </Checkbox.Root>
  )
}

function Details({ at, role: r, perms, onClose, onChanged }: { at: string; role: Role; perms: Perm[]; onClose(): void; onChanged(): void }) {
  const [name, setName] = useState(r.name)
  const [chosen, setChosen] = useState(r.perms)
  const [query, setQuery] = useState('')
  const gone = r.perms.filter((c) => !perms.some((p) => p.code === c))
  return (
    <Panel
      title={r.id ? r.name : t('roles.new')} submit={r.id ? undefined : t('roles.new')} onClose={onClose} draft={[name, [...chosen].sort()]}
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
        <Text as="legend" fontWeight="medium" textStyle="sm" mb="2">{t('roles.perms')}</Text>
        {perms.length > 12 && <Box mb="3"><Search label={t('roles.search')} value={query} onChange={setQuery} /></Box>}
        {!perms.length && <Text color="fg.muted">{t('roles.noPerms')}</Text>}
        {partsOf(perms.filter((p) => contains(query, p.name, p.code)), perms.length > 6).map(([part, items]) => (
          <Box key={part} mb={part ? '4' : undefined}>
            {part && <Part name={part} codes={items.map((p) => p.code)} chosen={chosen} onChange={setChosen} />}
            {items.map((p) => (
              <Tick key={p.code} checked={chosen.includes(p.code)} onChange={(on) => setChosen(toggled(chosen, p.code, on))} note={p.code}>{p.name}</Tick>
            ))}
          </Box>
        ))}
        {gone.map((c) => <Tick key={c} checked={chosen.includes(c)} onChange={(on) => setChosen(toggled(chosen, c, on))} note={t('roles.gone')}>{c}</Tick>)}
      </Box>
    </Panel>
  )
}
