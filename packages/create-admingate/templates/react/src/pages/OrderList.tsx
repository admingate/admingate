// SAMPLE PAGE — replace it. It talks to the example orders backend (examples/orders-backend-go in the
// AdminGate repo; `docker compose --profile example up` in deploy/) and shows the patterns a list page needs.
// Rename it, point it at your own API, and update `pages` in admingate.config.ts and the routes in App.tsx.
import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Alert, Badge, Button, Center, HStack, Heading, Input, Spinner, Stack, Table, Text } from '@chakra-ui/react'
import { Can, useShell } from '@admingate/shell-react'
import { errorText, type Order } from '../api'

const PAGE_SIZE = 20
const STATUS_COLOR = { pending: 'gray', paid: 'green', refund_requested: 'orange', refunded: 'purple' } as const

export default function OrderList() {
  const ctx = useShell()
  const [params, setParams] = useSearchParams()
  const q = params.get('q') ?? ''
  const page = Math.max(1, Number(params.get('page')) || 1)
  const [data, setData] = useState<{ items: Order[]; total: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ status: 'success' | 'error'; text: string } | null>(null)

  useEffect(() => {
    let current = true
    setLoading(true)
    setError('')
    const qs = new URLSearchParams({ q, page: String(page), page_size: String(PAGE_SIZE) })
    ctx
      .request(`/admin/orders?${qs}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(await errorText(res))
        return res.json()
      })
      .then(
        (d) => current && setData(d),
        (e: Error) => current && setError(e.message),
      )
      .finally(() => current && setLoading(false))
    return () => {
      current = false
    }
  }, [ctx, q, page, reload])

  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const value = String(new FormData(e.currentTarget).get('q') ?? '').trim()
    setParams(value ? { q: value } : {})
  }

  function goTo(p: number) {
    setParams({ ...(q && { q }), page: String(p) })
  }

  async function approve(id: string) {
    setBusy(id)
    setNotice(null)
    try {
      const res = await ctx.request(`/admin/refunds/${encodeURIComponent(id)}/approve`, { method: 'POST' })
      if (!res.ok) return setNotice({ status: 'error', text: await errorText(res) })
      setNotice({ status: 'success', text: `Refund for order ${id} approved.` })
      setReload((n) => n + 1)
    } catch (e) {
      setNotice({ status: 'error', text: (e as Error).message })
    } finally {
      setBusy(null)
    }
  }

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))

  return (
    <Stack gap="4">
      <Heading size="lg">Orders</Heading>
      <form onSubmit={search}>
        <HStack maxW="md">
          <Input name="q" key={q} defaultValue={q} placeholder="Search by order ID or customer" />
          <Button type="submit">Search</Button>
        </HStack>
      </form>

      {notice && (
        <Alert.Root status={notice.status}>
          <Alert.Indicator />
          <Alert.Title>{notice.text}</Alert.Title>
        </Alert.Root>
      )}

      {error ? (
        <Alert.Root status="error">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>Could not load orders</Alert.Title>
            <Alert.Description>{error}</Alert.Description>
          </Alert.Content>
          <Button size="sm" variant="outline" onClick={() => setReload((n) => n + 1)}>
            Retry
          </Button>
        </Alert.Root>
      ) : loading && !data ? (
        <Center py="10">
          <Spinner />
        </Center>
      ) : !data?.items.length ? (
        <Text color="fg.muted" py="10" textAlign="center">
          {q ? `No orders match "${q}".` : 'No orders yet.'}
        </Text>
      ) : (
        <Table.Root size="sm" opacity={loading ? 0.6 : 1}>
          <Table.Header>
            <Table.Row>
              <Table.ColumnHeader>Order</Table.ColumnHeader>
              <Table.ColumnHeader>Customer</Table.ColumnHeader>
              <Table.ColumnHeader textAlign="end">Amount</Table.ColumnHeader>
              <Table.ColumnHeader>Status</Table.ColumnHeader>
              <Table.ColumnHeader>Created</Table.ColumnHeader>
              <Table.ColumnHeader />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {data.items.map((o) => (
              <Table.Row key={o.id}>
                <Table.Cell>{o.id}</Table.Cell>
                <Table.Cell>{o.customer}</Table.Cell>
                <Table.Cell className="num">{o.amount.toFixed(2)}</Table.Cell>
                <Table.Cell>
                  <Badge colorPalette={STATUS_COLOR[o.status]}>{o.status.replace('_', ' ')}</Badge>
                </Table.Cell>
                <Table.Cell>{new Date(o.created_at).toLocaleString()}</Table.Cell>
                <Table.Cell textAlign="end">
                  {o.status === 'refund_requested' && (
                    <Can perm="refund:approve">
                      <Button size="xs" variant="outline" loading={busy === o.id} onClick={() => approve(o.id)}>
                        Approve refund
                      </Button>
                    </Can>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      )}

      <HStack justify="space-between">
        <Text color="fg.muted">{data?.total ?? 0} orders</Text>
        <HStack>
          <Button size="sm" variant="outline" disabled={page <= 1 || loading} onClick={() => goTo(page - 1)}>
            Previous
          </Button>
          <Text>
            Page {page} of {pages}
          </Text>
          <Button size="sm" variant="outline" disabled={page >= pages || loading} onClick={() => goTo(page + 1)}>
            Next
          </Button>
        </HStack>
      </HStack>
    </Stack>
  )
}
