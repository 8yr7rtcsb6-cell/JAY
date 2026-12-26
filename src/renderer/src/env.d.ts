/// <reference types="vite/client" />
import type { JayApi } from '@shared/ipc'

declare global {
  interface Window {
    jay: JayApi
  }
}
