import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { consumeApiKeyFromHash } from '@flare/core'
import './index.css'
import './App.css'
import './styles/globals.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary'

// Before React mounts: save a handed-over key and strip only that hash parameter.
consumeApiKeyFromHash()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
