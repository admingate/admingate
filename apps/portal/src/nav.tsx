import { Box, Button, Center, Flex, Input, Link, Stack, Text } from '@chakra-ui/react'
import { navigate } from 'admingate'
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { Icon, useHub } from './hub'
import { filterGroups, type NavGroup, type NavItem } from './route'

export const go = (href: string) => (e: MouseEvent) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  e.preventDefault()
  navigate(href)
}

export const appColor = (hue: number) => `oklch(0.52 0.15 ${hue})`
export const appTint = (hue: number) => `oklch(0.94 0.035 ${hue})`

/** The app's mark: first letter of its name on its colour; a gear for the administration. */
function Mark({ group, size }: { group: NavGroup; size: string }) {
  return (
    <Center
      boxSize={size} flexShrink={0} borderRadius="md" color="white" fontWeight="semibold" textStyle="xs" aria-hidden="true"
      style={{ background: group.hue === undefined ? 'var(--chakra-colors-gray-600)' : appColor(group.hue) }}
    >
      {group.hue === undefined ? <Icon name="settings" size={14} /> : [...group.label][0]?.toUpperCase()}
    </Center>
  )
}

/** The portal's only navigation: a button naming the current place, opening a panel with every app and page. */
export function NavPanel({ groups, path }: { groups: NavGroup[]; path: string }) {
  const { t } = useHub()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => setOpen(false), [path])
  useEffect(() => setQuery(''), [open])

  const here = groups.find((g) => path.split('/')[1] === g.key)
  const page = here?.items.find((i) => i.active)
  const shown = filterGroups(groups, query)
  const first = shown[0]?.items[0]
  const top = shown.find((g) => g.hue === undefined)
  const apps = shown.filter((g) => g.hue !== undefined)
  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && open) close()
  }
  const onBlur = (e: FocusEvent) => {
    if (e.relatedTarget && !root.current?.contains(e.relatedTarget)) setOpen(false)
  }
  // Also closes when the link leads to the page already shown.
  const follow = (href: string) => (e: MouseEvent) => {
    go(href)(e)
    if (e.defaultPrevented) setOpen(false)
  }
  return (
    <Box ref={root} onKeyDown={onKeyDown} onBlur={onBlur} minW="0">
      <Button
        ref={trigger} colorPalette="gray" variant={open ? 'subtle' : 'ghost'} size="sm" maxW="full"
        aria-expanded={open} aria-controls="nav-panel" onClick={() => setOpen(!open)}
      >
        {here && <Mark group={here} size="6" />}
        <Text truncate fontWeight="semibold">
          {here?.label ?? t('menu')}
          {page && (
            <Text as="span" fontWeight="normal" color="fg.muted">
              {' / '}
              {page.label}
            </Text>
          )}
        </Text>
        <Box transform={open ? 'rotate(180deg)' : undefined} transition="transform 0.15s" _motionReduce={{ transition: 'none' }}>
          <Icon name="down" size={14} />
        </Box>
      </Button>
      {open && (
        <>
          <Box position="fixed" inset="0" top="52px" bg="blackAlpha.500" onClick={close} />
          <Box
            as="nav" id="nav-panel" aria-label={t('menu')} position="absolute" top="100%" insetX="0" bg="bg.muted" borderBottomWidth="1px" shadow="lg"
            maxH="calc(100dvh - 52px)" overflowY="auto" px={{ base: '4', md: '6' }} py="5"
          >
            <Flex gap="3" mb="5" align="center" wrap="wrap">
              <Box
                as="form" flex="1 1 260px" maxW="420px"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!first) return
                  navigate(first.href)
                  setOpen(false)
                }}
              >
                <Input
                  bg="bg" autoFocus type="search" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('nav.search')} aria-label={t('nav.search')}
                />
              </Box>
              {/* The portal's own administration is not one of the apps: it stays apart from them. */}
              {top && (
                <Flex align="center" wrap="wrap" gap="1" ms={{ md: 'auto' }} role="group" aria-label={top.label}>
                  <Mark group={top} size="6" />
                  <Text fontWeight="semibold" textStyle="sm" ms="1" me="1">{top.label}</Text>
                  {top.items.map((i) => <NavLink key={i.href} item={i} onClick={follow(i.href)} />)}
                </Flex>
              )}
            </Flex>
            {shown.length === 0 && <Text color="fg.muted" pb="2">{t('nav.none')}</Text>}
            <Box css={{ columnWidth: '220px', columnGap: '1rem' }}>
              {apps.map((g) => (
                <Box key={g.key} mb="4" bg="bg" borderRadius="lg" borderWidth="1px" overflow="hidden" css={{ breakInside: 'avoid' }} role="group" aria-label={g.label}>
                  <Flex align="center" gap="2.5" px="3" py="2.5" style={{ background: appTint(g.hue!) }}>
                    <Mark group={g} size="7" />
                    <Text fontWeight="semibold" truncate>{g.label}</Text>
                  </Flex>
                  <Stack gap="0.5" p="1.5">
                    {g.items.map((i) => <NavLink key={i.href} item={i} onClick={follow(i.href)} />)}
                  </Stack>
                </Box>
              ))}
            </Box>
          </Box>
        </>
      )}
    </Box>
  )
}

function NavLink({ item, onClick }: { item: NavItem; onClick(e: MouseEvent): void }) {
  return (
    <Link
      href={item.href} onClick={onClick} aria-current={item.active ? 'page' : undefined}
      display="flex" alignItems="center" gap="2.5" px="2.5" py="1.5" borderRadius="md" textStyle="sm" textDecoration="none"
      color={item.active ? 'brand.fg' : 'fg.muted'} bg={item.active ? 'brand.subtle' : undefined} fontWeight={item.active ? 'medium' : 'normal'}
      _hover={{ bg: item.active ? 'brand.subtle' : 'bg.emphasized', color: item.active ? 'brand.fg' : 'fg' }}
    >
      <Flex w="4" flexShrink={0}><Icon name={item.icon} /></Flex>
      <Text truncate>{item.label}</Text>
    </Link>
  )
}
