import { createRoot } from 'react-dom/client'
import { BrowserRouter, useRoutes } from 'react-router'
import { routes } from './routes'
import './style.css'

const Pages = () => useRoutes(routes)

createRoot(document.getElementById('root')!).render(
  <BrowserRouter basename={import.meta.env.BASE_URL}>
    <main>
      <Pages />
    </main>
  </BrowserRouter>,
)
