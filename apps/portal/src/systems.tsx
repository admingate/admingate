import { Box, Center, HStack, Table, Text } from '@chakra-ui/react'
import type { ReactNode } from 'react'
import { Icon, Select, useHub, useLoad } from './hub'
import { appList, byGroup } from './route'

export const appColor = (hue: number) => `oklch(0.54 0.12 ${hue})`
export const appTint = (hue: number) => `oklch(0.965 0.016 ${hue})`

/** An app's mark: the first letter of its name on its colour; without a name the gear of the top level. */
export function Mark({ label, hue, size = '5' }: { label?: string; hue?: number; size?: string }) {
  return (
    <Center
      boxSize={size} flexShrink={0} borderRadius="sm" color="white" fontWeight="semibold" fontSize="2xs" lineHeight="1" aria-hidden="true"
      style={{ background: hue === undefined ? 'var(--chakra-colors-gray-500)' : appColor(hue) }}
    >
      {label ? [...label][0]!.toUpperCase() : <Icon name="settings" size={12} />}
    </Center>
  )
}

export interface System {
  code: string
  name: string
  group: string
  hue?: number
}

/** Every app the signed-in account may know about, group by group. Disabled and unpublished ones need
 *  apps:read; apps in `used` that stay unknown are listed by their code. */
export function useSystems(used: string[] = []) {
  const { api, can, apps, profile, t } = useHub()
  const all = useLoad(() => (can('admingate/apps:read') ? api<{ items: System[] }>('/v1/admin/apps') : Promise.resolve({ items: [] as System[] })))
  const mine = appList(apps, profile)
  const hue = (code: string) => mine.find((a) => a.code === code)?.hue
  const known: System[] = (all.data?.items ?? []).map(({ code, name, group }) => ({ code, name, group, hue: hue(code) }))
  for (const { code, name, group = '' } of mine) if (!known.some((s) => s.code === code)) known.push({ code, name, group, hue: hue(code) })
  for (const code of used) if (code && code !== 'admingate' && !known.some((s) => s.code === code)) known.push({ code, name: code, group: '' })
  const systems = byGroup(known).flatMap((g) => g.items)
  return {
    systems,
    find: (code: string) => systems.find((s) => s.code === code),
    /** '' is the top level. */
    nameOf: (code: string) => (code === '' || code === 'admingate' ? t('top') : (systems.find((s) => s.code === code)?.name ?? code)),
  }
}

/** Filter by app; '' stands for the top level and null for everywhere. */
export function SystemSelect({ systems, value, onChange }: { systems: System[]; value: string | null; onChange(v: string | null): void }) {
  const { t } = useHub()
  const groups = byGroup(systems)
  return (
    <Select label={t('system')} value={value === null ? '' : `=${value}`} onChange={(v) => onChange(v ? v.slice(1) : null)}>
      <option value="=">{t('top')}</option>
      <SystemOptions groups={groups} prefix="=" />
    </Select>
  )
}
export function SystemOptions({ groups, prefix = '' }: { groups: { name: string; items: System[] }[]; prefix?: string }) {
  const { t } = useHub()
  return groups.map((g) => {
    const options = g.items.map((s) => <option key={s.code} value={prefix + s.code}>{s.name}</option>)
    return groups.length > 1 ? <optgroup key={g.name} label={g.name || t('nav.other')}>{options}</optgroup> : options
  })
}

/** The heading of a part of a table: what it is and how many rows follow. */
export function SectionRow({ cols, mark, title, count, children }: { cols: number; mark?: ReactNode; title: string; count?: number; children?: ReactNode }) {
  return (
    <Table.Row bg="bg.subtle">
      <Table.Cell colSpan={cols} py="2">
        <HStack gap="2">
          {mark}
          <Text as="h2" fontWeight="semibold" textStyle="sm">{title}</Text>
          {count !== undefined && <Text color="fg.muted" fontVariantNumeric="tabular-nums">{count}</Text>}
          <Box flex="1" />
          {children}
        </HStack>
      </Table.Cell>
    </Table.Row>
  )
}

/** SectionRow for an app ('' or 'admingate' = the top level). */
export function SystemRow({ code, system, cols, count, children }: { code: string; system?: System; cols: number; count: number; children?: ReactNode }) {
  const { t } = useHub()
  const top = code === '' || code === 'admingate'
  const name = top ? t('top') : (system?.name ?? code)
  return (
    <SectionRow cols={cols} count={count} title={name} mark={<Mark label={top ? undefined : name} hue={system?.hue} />}>
      {children}
    </SectionRow>
  )
}
