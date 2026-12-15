// SAMPLE PAGE — replace it. It talks to the example orders backend (examples/orders-backend-go in the
// AdminGate repo; `docker compose --profile example up` in deploy/) and shows the patterns a form page needs.
// Rename it, point it at your own API, and update `pages` in admingate.config.ts and the routes in App.tsx.
import { useState, type FormEvent } from 'react'
import { Alert, Button, Field, Heading, Input, Stack, Text } from '@chakra-ui/react'
import { useShell } from '@admingate/shell-react'
import { errorText, type Order } from '../api'

type Fields = { order_id: string; amount: string }
const EMPTY: Fields = { order_id: '', amount: '' }

function validate(f: Fields): Partial<Fields> {
  const errors: Partial<Fields> = {}
  if (!/^\d+$/.test(f.order_id.trim())) errors.order_id = 'Enter a numeric order ID.'
  if (!/^\d+(\.\d{1,2})?$/.test(f.amount.trim()) || Number(f.amount) <= 0) errors.amount = 'Enter a positive amount, at most 2 decimals.'
  return errors
}

// Compare money in cents, never as floats.
const cents = (v: string | number) => Math.round(Number(v) * 100)

export default function RefundForm() {
  const ctx = useShell()
  const [fields, setFields] = useState(EMPTY)
  const [errors, setErrors] = useState<Partial<Fields>>({})
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState<{ status: 'success' | 'error'; text: string } | null>(null)

  const set = (k: keyof Fields) => (e: { target: { value: string } }) => setFields({ ...fields, [k]: e.target.value })

  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs = validate(fields)
    setErrors(errs)
    setResult(null)
    if (Object.keys(errs).length) return
    const id = encodeURIComponent(fields.order_id.trim())
    setSubmitting(true)
    try {
      // Check the order first, so a typo in the ID or amount cannot approve the wrong refund.
      const res = await ctx.request(`/admin/orders/${id}`)
      if (!res.ok) return setResult({ status: 'error', text: res.status === 404 ? 'Order not found.' : await errorText(res) })
      const order: Order = await res.json()
      if (order.status !== 'refund_requested') return setResult({ status: 'error', text: `Order ${order.id} is ${order.status}, not awaiting refund approval.` })
      if (cents(order.amount) !== cents(fields.amount)) return setErrors({ amount: `Does not match the order amount (${order.amount.toFixed(2)}).` })
      const approve = await ctx.request(`/admin/refunds/${id}/approve`, { method: 'POST' })
      if (!approve.ok) return setResult({ status: 'error', text: await errorText(approve) })
      setResult({ status: 'success', text: `Refund of ${order.amount.toFixed(2)} for order ${order.id} approved.` })
      setFields(EMPTY)
    } catch (err) {
      setResult({ status: 'error', text: (err as Error).message })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <Stack gap="4" maxW="md">
        <Heading size="lg">Approve refund</Heading>
        <Text color="fg.muted">Enter the order ID and its amount to confirm the refund.</Text>
        {result && (
          <Alert.Root status={result.status}>
            <Alert.Indicator />
            <Alert.Title>{result.text}</Alert.Title>
          </Alert.Root>
        )}
        <Field.Root required invalid={!!errors.order_id}>
          <Field.Label>
            Order ID <Field.RequiredIndicator />
          </Field.Label>
          <Input value={fields.order_id} onChange={set('order_id')} inputMode="numeric" />
          <Field.ErrorText>{errors.order_id}</Field.ErrorText>
        </Field.Root>
        <Field.Root required invalid={!!errors.amount}>
          <Field.Label>
            Amount <Field.RequiredIndicator />
          </Field.Label>
          <Input value={fields.amount} onChange={set('amount')} inputMode="decimal" placeholder="0.00" />
          <Field.ErrorText>{errors.amount}</Field.ErrorText>
        </Field.Root>
        <Button type="submit" loading={submitting} alignSelf="start">
          Approve refund
        </Button>
      </Stack>
    </form>
  )
}
