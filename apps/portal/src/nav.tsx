import { Box, Button, Flex, Input, Link, Stack, Text } from '@chakra-ui/react'
import { navigate } from 'admingate'
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { Icon, useHub } from './hub'
import { filterGroups, type NavGroup } from './route'

export const go = (href: string) => (e: MouseEvent) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
  e.preventDefault()
  navigate(href)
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
        <Text truncate>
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
            as="nav" id="nav-panel" aria-label={t('menu')} position="absolute" top="100%" insetX="0" bg="bg" borderBottomWidth="1px" shadow="lg"
            maxH="calc(100dvh - 52px)" overflowY="auto" px={{ base: '4', md: '6' }} py="5"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault()
                if (!first) return
                navigate(first.href)
                setOpen(false)
              }}
            >
              <Input
                autoFocus maxW="420px" mb="5" type="search" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder={t('nav.search')} aria-label={t('nav.search')}
              />
            </form>
            {shown.length === 0 && <Text color="fg.muted" pb="2">{t('nav.none')}</Text>}
            <Box css={{ columnWidth: '220px', columnGap: '1.5rem' }}>
              {shown.map((g) => (
                <Box key={g.key} pb="6" css={{ breakInside: 'avoid' }}>
                  <Text fontWeight="semibold" px="3" mb="1.5" truncate>{g.label}</Text>
                  <Stack gap="0.5">
                    {g.items.map((i) => (
                      <Link
                        key={i.href} href={i.href} onClick={follow(i.href)} aria-current={i.active ? 'page' : undefined}
                        display="flex" alignItems="center" gap="2.5" px="3" py="2" borderRadius="md" textStyle="sm" textDecoration="none"
                        color={i.active ? 'brand.fg' : 'fg.muted'} bg={i.active ? 'brand.subtle' : undefined} fontWeight={i.active ? 'medium' : 'normal'}
                        _hover={{ bg: i.active ? 'brand.subtle' : 'bg.muted', color: i.active ? 'brand.fg' : 'fg' }}
                      >
                        <Flex w="4" flexShrink={0}><Icon name={i.icon} /></Flex>
                        <Text truncate>{i.label}</Text>
                      </Link>
                    ))}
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
