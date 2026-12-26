import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App.tsx'
import { ConsentPage } from './components/ConsentPage'

const isConsentPage = window.location.pathname === '/oauth/consent'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isConsentPage ? <ConsentPage /> : <App />}
  </StrictMode>,
)
