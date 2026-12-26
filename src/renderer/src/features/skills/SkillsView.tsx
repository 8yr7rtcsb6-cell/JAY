import { Page } from '@/components/Page'
import { useSkills } from '@/stores/skills'
import { Library } from './Library'
import { SubTabs } from '@/components/SubTabs'
import { Workspace } from './Workspace'

const TABS = [{ id: 'invent', label: 'Invent' }, { id: 'library', label: 'Library' }] as const

export function SkillsView(): React.JSX.Element {
  const tab = useSkills((state) => state.tab)
  return (
    <Page title="Skill Inventor" description="JAY builds what it can’t do yet, tests it in a sandbox, and installs it when you say yes.">
      <div className="mb-6"><SubTabs label="Skill Inventor" tabs={TABS} value={tab} onChange={(next) => useSkills.getState().show({ tab: next })} /></div>
      {tab === 'invent' ? <Workspace /> : <Library />}
    </Page>
  )
}
