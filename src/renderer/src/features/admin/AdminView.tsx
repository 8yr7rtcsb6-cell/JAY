import { useCallback, useEffect, useState } from 'react'
import { ADMIN_ROLES, type AdminAction, type AdminOverview } from '@shared/admin'
import type { WorkReply } from '@shared/engineering'
import { Page } from '@/components/Page'
import { SubTabs } from '@/components/SubTabs'
import { useAdmin } from '@/stores/admin'
import { AdminLog } from './AdminLog'
import { AppRules } from './AppRules'
import { Users } from './Users'

const TABS = [
  { id: 'users', label: 'Users' },
  { id: 'rules', label: 'Plans and settings' },
  { id: 'log', label: 'Activity' }
] as const

export const act = (action: AdminAction, password: string): Promise<WorkReply<AdminOverview>> => window.jay.admin.act({ action, password })

/** For JAY's own administrators. The database refuses everyone else, whatever the window shows. */
export function AdminView(): React.JSX.Element {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('users')
  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [notice, setNotice] = useState('')
  const load = useCallback(async (): Promise<void> => {
    const reply = await window.jay.admin.overview()
    if (reply.ok) setOverview(reply.value)
    setNotice(reply.ok ? '' : reply.message)
  }, [])
  useEffect(() => void load(), [load])
  const changed = (next: AdminOverview): void => {
    setOverview(next)
    void useAdmin.getState().load()
  }

  if (!overview) return <p role={notice ? 'alert' : undefined} className={`p-6 ${notice ? 'text-amber' : 'text-mute'}`}>{notice || 'Asking the server…'}</p>
  const { role, users, activeWeek, newWeek, granted, revoked, suspended } = overview
  return (
    <Page
      title="Administration"
      description={`You are JAY’s ${ADMIN_ROLES[role].toLowerCase()}. ${users} ${users === 1 ? 'person has' : 'people have'} an online account: ${newWeek} new this week, ${activeWeek} signed in this week, ${granted} got Professional for free, ${revoked} had it taken away, ${suspended} suspended.`}
    >
      <SubTabs label="Administration" tabs={TABS} value={tab} onChange={setTab} />
      <div className="mt-6">
        {tab === 'users' && <Users myRole={role} onChange={changed} />}
        {tab === 'rules' && <AppRules saved={overview.settings} onChange={changed} />}
        {tab === 'log' && <AdminLog />}
      </div>
    </Page>
  )
}
