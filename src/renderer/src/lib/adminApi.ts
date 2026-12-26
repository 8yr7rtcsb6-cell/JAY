import type { JayApi } from '@shared/ipc'

/** What the pages for administrators ask. In JAY the main process answers, on the web page JAY's server does. */
export type AdminApi = Pick<JayApi['admin'], 'claim' | 'overview' | 'users' | 'log' | 'security' | 'status' | 'act'>

let answering: AdminApi | null = null
export const adminApi = (): AdminApi => answering ?? window.jay.admin
export const answerAdminWith = (api: AdminApi): void => void (answering = api)
