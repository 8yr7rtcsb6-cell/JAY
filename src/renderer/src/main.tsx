import '@fontsource-variable/saira/wdth.css'
import './styles/index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Boundary } from './components/Boundary'
import { Entrance } from './features/security/Entrance'
import { RecoveryNote } from './features/ultron/RecoveryNote'
import { watchFaults } from './lib/report'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root')

watchFaults()
createRoot(root).render(
  <StrictMode>
    <Boundary>
      <Entrance />
      <RecoveryNote />
    </Boundary>
  </StrictMode>
)
