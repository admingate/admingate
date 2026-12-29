import { Box, Button, Center, Stack, Text } from '@chakra-ui/react'
import { useEffect, useState } from 'react'
import { api } from './api'
import { errorText, list, maybe, t, time } from './i18n'
import { Empty, Facts, notify, PageHead, Panel, Problem, Row, Rows, Search, steady, Table } from './ui'

interface Entry {
  id: number
  at: string
  actor: string
  action: string
  target: string
  detail: Record<string, unknown> | null
  ip: string
}

/** What happened: at the top level, or in one system. */
export function Audit({ code }: { code?: string }) {
  const path = code ? `/systems/${code}/audit` : '/audit'
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<Entry[]>()
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<Entry | null>(null)
  const read = (before?: number) => api<{ items: Entry[]; more: boolean }>(`${path}?${new URLSearchParams({ q: query, ...(before ? { before: String(before) } : {}) })}`)

  useEffect(() => {
    let live = true
    const timer = setTimeout(() => {
      ;(items ? read() : steady(read())).then((r) => live && (setItems(r.items), setMore(r.more), setError('')), (e) => live && setError(errorText(e)))
    }, query ? 250 : 0)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query, path]) // eslint-disable-line react-hooks/exhaustive-deps

  const label = (e: Entry) => maybe(`action.${e.action}`) ?? e.action
  return (
    <>
      <PageHead title={t('audit')} search={<Search label={t('audit.search')} value={query} onChange={setQuery} />} />
      {error ? <Problem text={error} /> : !items ? <Rows /> : !items.length ? (query ? <Text color="fg.muted">{t('noMatch')}</Text> : <Empty title={t('audit.empty')} />) : (
        <Stack gap="6">
          <Table columns="minmax(0, 5fr) minmax(0, 4fr) minmax(0, 5fr) minmax(155px, 4fr)" heads={[t('audit.by'), t('audit.action'), t('audit.target'), t('audit.at')]}>
            {items.map((e) => (
              <Row key={e.id} title={e.actor} cells={[label(e), e.target, time(e.at)]} onOpen={() => setOpen(e)} />
            ))}
          </Table>
          {more && (
            <Center>
              <Button variant="outline" onClick={() => read(items.at(-1)!.id).then((r) => (setItems([...items, ...r.items]), setMore(r.more)), (e) => notify(errorText(e), 'error'))}>{t('more')}</Button>
            </Center>
          )}
        </Stack>
      )}
      {open && (
        <Panel title={label(open)} onClose={() => setOpen(null)}>
          <Facts items={[['audit.by', open.actor], ['audit.target', open.target], ['audit.at', time(open.at)], ['audit.ip', open.ip || t('none')]]} />
          {open.detail && Object.entries(open.detail).filter(([, v]) => v !== null && !(Array.isArray(v) && !v.length)).map(([k, v]) => (
            <Box key={k} borderTopWidth="1px" pt="4">
              <Text fontWeight="medium" mb="1">{maybe(`field.${k}`) ?? k}</Text>
              {isChange(k, v) ? (
                <>
                  <Text color="fg.muted" wordBreak="break-word">{t('audit.from')}: {show(v[0])}</Text>
                  <Text wordBreak="break-word">{t('audit.to')}: {show(v[1])}</Text>
                </>
              ) : <Text wordBreak="break-word">{show(v)}</Text>}
            </Box>
          ))}
        </Panel>
      )}
    </>
  )
}

// A change is [before, after]; perms and admin_of of something created or deleted are plain lists.
const isChange = (key: string, v: unknown): v is [unknown, unknown] => Array.isArray(v) && v.length === 2 && (key === 'roles' ? v.some((x) => Array.isArray(x) || x === null) : key === 'perms' ? Array.isArray(v[0]) : key !== 'admin_of')

function show(v: unknown): string {
  if (v === true) return t('yes')
  if (v === false) return t('no')
  if (v === null || v === undefined || v === '') return t('none')
  if (Array.isArray(v)) return list(v.map(show)) || t('none')
  if (typeof v === 'object') return 'system' in v ? `${(v as { system: string }).system}${(v as { admin?: boolean }).admin ? ` (${t('users.adminBadge')})` : ''}` : JSON.stringify(v)
  return String(v)
}
