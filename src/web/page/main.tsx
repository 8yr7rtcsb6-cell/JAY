import '@fontsource-variable/saira/wdth.css'
import './index.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { answerAdminWith } from '@/lib/adminApi'
import { webAdmin } from './server'
import { WebApp } from './WebApp'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root')

answerAdminWith(webAdmin)
createRoot(root).render(
  <StrictMode>
    <WebApp />
  </StrictMode>
)
