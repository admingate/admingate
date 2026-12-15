import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { Box, ChakraProvider, Spinner } from '@chakra-ui/react'
import { system } from '@admingate/chakra-theme'
import { useShell } from '@admingate/shell-react'
import './app.css'

// Pages are separate chunks, loaded on first visit.
const OrderList = lazy(() => import('./pages/OrderList'))
const RefundForm = lazy(() => import('./pages/RefundForm'))

export default function App() {
  const { basePath } = useShell()
  return (
    <ChakraProvider value={system}>
      <BrowserRouter basename={basePath}>
        <Box p="6">
          <Suspense fallback={<Spinner />}>
            <Routes>
              <Route path="list" element={<OrderList />} />
              <Route path="refund" element={<RefundForm />} />
              <Route path="*" element={<Navigate to="/list" replace />} />
            </Routes>
          </Suspense>
        </Box>
      </BrowserRouter>
    </ChakraProvider>
  )
}
