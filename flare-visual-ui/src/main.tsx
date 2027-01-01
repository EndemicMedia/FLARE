import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { consumeApiKeyFromHash } from '@flare/core'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
// Before the app's own styles, as in the build, where it is in a chunk loaded first.
import 'reactflow/dist/style.css'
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
