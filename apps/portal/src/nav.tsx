import { Box, Button, Center, Flex, Grid, Input, Link, Stack, Text } from '@chakra-ui/react'
import { navigate } from 'admingate'
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Icon, useHub } from './hub'
import { byGroup, filterGroups, type NavGroup, type NavItem } from './route'
import { appColor, Mark } from './systems'

export const go = (href: string) => (e: MouseEvent) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  e.preventDefault()
  navigate(href)
}

const markOf = (g: NavGroup, size?: string) => <Mark label={g.hue === undefined ? undefined : g.label} hue={g.hue} size={size} />

/** The pages of the place one is in, side by side in the top bar. */
export function NavTabs({ group }: { group: NavGroup }) {
  return (
    <Flex as="nav" aria-label={group.label} flex="1" minW="0" alignSelf="stretch" gap="1" overflowX="auto" display={{ base: 'none', md: 'flex' }} css={{ scrollbarWidth: 'none' }}>
      {group.items.map((i) => (
        <Link
          key={i.href} href={i.href} onClick={go(i.href)} aria-current={i.active ? 'page' : undefined}
          display="flex" alignItems="center" px="3" textStyle="sm" whiteSpace="nowrap" textDecoration="none" outlineOffset="-3px"
          color={i.active ? 'fg' : 'fg.muted'} fontWeight={i.active ? 'semibold' : 'normal'} _hover={{ color: 'fg' }}
          borderBottomWidth="2px" borderColor="transparent" borderTopWidth="2px" borderTopColor="transparent"
          style={i.active ? { borderBottomColor: group.hue === undefined ? 'var(--chakra-colors-gray-600)' : appColor(group.hue) } : undefined}
        >
          {i.label}
        </Link>
      ))}
    </Flex>
  )
}

/** The switch between apps: a button naming the current one, opening a panel with every app and page. */
export function NavPanel({ groups, here }: { groups: NavGroup[]; here?: NavGroup }) {
  const { t } = useHub()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const page = here?.items.find((i) => i.active)
  useEffect(() => setOpen(false), [here?.key, page?.href])
  useEffect(() => setQuery(''), [open])

  const shown = filterGroups(groups, query)
  const first = shown[0]?.items[0]
  const top = shown.find((g) => g.hue === undefined)
  const parts = byGroup(shown.filter((g) => g.hue !== undefined))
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
    <Box ref={root} onKeyDown={onKeyDown} onBlur={onBlur} minW="0" flexShrink={{ md: 0 }}>
      <Button
        ref={trigger} colorPalette="gray" variant={open ? 'subtle' : 'ghost'} size="sm" px="2" maxW="full"
        aria-expanded={open} aria-controls="nav-panel" onClick={() => setOpen(!open)}
      >
        {here && markOf(here, '6')}
        <Text truncate fontWeight="semibold">
          {here?.label ?? t('menu')}
          {page && (
            <Text as="span" fontWeight="normal" color="fg.muted" display={{ md: 'none' }}>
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
          <Box position="fixed" inset="0" top="52px" bg="blackAlpha.400" onClick={close} />
          <Box
            as="nav" id="nav-panel" aria-label={t('menu')} position="absolute" top="100%" insetX="0" bg="bg" shadow="lg"
            maxH="calc(100dvh - 52px)" overflowY="auto" px={{ base: '4', md: '6' }} pt="3" pb="1"
          >
            <Box
              as="form" mb="3" w={{ base: 'full', md: '320px' }}
              onSubmit={(e) => {
                e.preventDefault()
                if (!first) return
                navigate(first.href)
                setOpen(false)
              }}
            >
              <Input
                size="sm" autoFocus type="search" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder={t('nav.search')} aria-label={t('nav.search')}
              />
            </Box>
            {shown.length === 0 && <Text color="fg.muted" pb="4">{t('nav.none')}</Text>}
            {parts.map((part) => (
              <Part key={part.name} title={part.name || (parts.length > 1 ? t('nav.other') : t('admin.apps'))}>
                <Grid templateColumns="repeat(auto-fill, minmax(164px, 1fr))" gapX="4" gapY="3">
                  {part.items.map((g) => {
                    const pages = g.items.filter((i) => !i.manage)
                    const manage = g.items.find((i) => i.manage)
                    const lead = g.items[0]!
                    return (
                      <Box key={g.key} role="group" aria-label={g.label} minW="0">
                        <Flex align="center" gap="1">
                          <Link
                            href={lead.href} onClick={follow(lead.href)} display="flex" alignItems="center" gap="2" px="2" py="1" minW="0" borderRadius="md"
                            color="fg" fontWeight="semibold" textStyle="sm" textDecoration="none" _hover={{ bg: 'bg.muted' }}
                          >
                            {markOf(g)}
                            <Text truncate>{g.label}</Text>
                          </Link>
                          {manage && (
                            <Link
                              href={manage.href} onClick={follow(manage.href)} aria-label={`${g.label}: ${manage.label}`} title={manage.label} aria-current={manage.active ? 'page' : undefined}
                              color={manage.active ? 'fg' : 'fg.subtle'} bg={manage.active ? 'bg.emphasized' : undefined} borderRadius="md" _hover={{ bg: 'bg.muted', color: 'fg' }}
                            >
                              <Center boxSize="7"><Icon name="users" size={14} /></Center>
                            </Link>
                          )}
                        </Flex>
                        <Stack gap="0">{pages.map((i) => <PanelLink key={i.href} item={i} indent onClick={follow(i.href)} />)}</Stack>
                      </Box>
                    )
                  })}
                </Grid>
              </Part>
            ))}
            {/* The portal's own administration is not one of the apps: it stays apart from them. */}
            {top && (
              <Part title={top.label}>
                <Flex wrap="wrap" gap="1">{top.items.map((i) => <PanelLink key={i.href} item={i} onClick={follow(i.href)} />)}</Flex>
              </Part>
            )}
          </Box>
        </>
      )}
    </Box>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Grid templateColumns={{ base: '1fr', lg: '112px 1fr' }} gap={{ base: '1', lg: '4' }} borderTopWidth="1px" py="2.5">
      <Text textStyle="sm" color="fg.muted" py="1">{title}</Text>
      {children}
    </Grid>
  )
}

function PanelLink({ item, indent, onClick }: { item: NavItem; indent?: boolean; onClick(e: MouseEvent): void }) {
  return (
    <Link
      href={item.href} onClick={onClick} aria-current={item.active ? 'page' : undefined}
      display="block" ps={indent ? '9' : '2'} pe="2" py={indent ? { base: '1', md: '0.5' } : '1'} borderRadius="md" textStyle="sm" textDecoration="none" truncate
      color={item.active ? 'fg' : 'fg.muted'} bg={item.active ? 'bg.emphasized' : undefined} fontWeight={item.active ? 'medium' : 'normal'}
      _hover={{ bg: item.active ? 'bg.emphasized' : 'bg.muted', color: 'fg' }}
    >
      {item.label}
    </Link>
  )
}
