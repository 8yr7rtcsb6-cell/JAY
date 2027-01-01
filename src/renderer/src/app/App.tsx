import { useEffect, useState } from 'react'
import { DEFAULT_SETTINGS } from '@shared/defaults'
import type { Recovery } from '@shared/library'
import { shortcutOf } from '@/lib/keys'
import { onDemand, prepareQuietly } from '@/lib/onDemand'
import { watchLook } from '@/lib/look'
import { watchCloudCopy } from '@/stores/cloudCopy'
import { SplitView } from '@/components/SplitView'
import { TitleBar } from '@/components/TitleBar'
import { JayPanel } from '@/features/jay/JayPanel'
import { Stage } from '@/features/stage/Stage'
import { flushPersist, startPersist } from '@/lib/persist'
import { watchPictures } from '@/lib/pictures'
import { resumeSession, watchSession } from '@/lib/session'
import { usePolling } from '@/lib/usePolling'
import { useAdmin } from '@/stores/admin'
import { useAccount } from '@/stores/account'
import { useAssets } from '@/stores/assets'
import { useCad } from '@/stores/cad'
import { useChat } from '@/stores/chat'
import { useCloud } from '@/stores/cloud'
import { useCouncil } from '@/stores/council'
import { useDownloads } from '@/stores/downloads'
import { useFiling } from '@/stores/filing'
import { useMedia } from '@/stores/media'
import { useMemory } from '@/stores/memory'
import { useProjects } from '@/stores/projects'
import { useSpeaker } from '@/stores/speaker'
import { useSystem } from '@/stores/system'
import { useUi } from '@/stores/ui'
import { useVoice } from '@/stores/voice'
import { useVoiceFiles } from '@/stores/voiceFiles'
import { useComputer } from '@/stores/computer'
import { useSkills } from '@/stores/skills'
import { useUltron } from '@/stores/ultron'
import { Boundary } from '@/components/Boundary'
import { UpdateNotice } from '@/features/update/UpdateNotice'
import { useUpdate } from '@/stores/update'
import { AppNotice } from './AppNotice'
import { RecoveryNotice } from './RecoveryNotice'
import { SECTIONS, type SectionId } from './sections'

/** Each section is loaded when it is first opened, so that JAY starts quickly. */
const AdminView = onDemand(async () => (await import('@/features/admin/AdminView')).AdminView)
const AssetsView = onDemand(async () => (await import('@/features/assets/AssetsView')).AssetsView)
const CadView = onDemand(async () => (await import('@/features/cad/CadView')).CadView)
const ConnectionsView = onDemand(async () => (await import('@/features/connections/ConnectionsView')).ConnectionsView)
const CouncilView = onDemand(async () => (await import('@/features/council/CouncilView')).CouncilView)
const ForgeView = onDemand(async () => (await import('@/features/forge/ForgeView')).ForgeView)
const ImagineView = onDemand(async () => (await import('@/features/imagine/ImagineView')).ImagineView)
const MemoryView = onDemand(async () => (await import('@/features/memory/MemoryView')).MemoryView)
const PhysicsView = onDemand(async () => (await import('@/features/physics/PhysicsView')).PhysicsView)
const ProjectsView = onDemand(async () => (await import('@/features/projects/ProjectsView')).ProjectsView)
const SecurityView = onDemand(async () => (await import('@/features/security/SecurityView')).SecurityView)
const SettingsView = onDemand(async () => (await import('@/features/settings/SettingsView')).SettingsView)
const ComputerView = onDemand(async () => (await import('@/features/computer/ComputerView')).ComputerView)
const SkillsView = onDemand(async () => (await import('@/features/skills/SkillsView')).SkillsView)
const UltronView = onDemand(async () => (await import('@/features/ultron/UltronView')).UltronView)
const SetupWizard = onDemand(async () => (await import('@/features/setup/SetupWizard')).SetupWizard)

const PREPARED = [AdminView, AssetsView, CadView, ConnectionsView, CouncilView, ForgeView, ImagineView, MemoryView, PhysicsView, ProjectsView, SecurityView, SettingsView, ComputerView, SkillsView, UltronView]

/** Three views of one stage. It stays when switching between them, because building the 3D workspace takes a while. */
const STAGES: ReadonlySet<SectionId> = new Set<SectionId>(['dashboard', 'vision', 'studio'])

const TELEMETRY_INTERVAL_MS = 2000
const CONNECTIONS_INTERVAL_MS = 5000
/** Only asks the main process, which hears from the server once an hour. */
const STANDING_INTERVAL_MS = 60_000

function SectionView({ section }: { section: SectionId }): React.JSX.Element {
  switch (section) {
    case 'dashboard':
    case 'vision':
    case 'studio':
      return <Stage view={section} />
    case 'forge':
      return <ForgeView.View />
    case 'cad':
      return <CadView.View />
    case 'physics':
      return <PhysicsView.View />
    case 'imagine':
      return <ImagineView.View />
    case 'council':
      return <CouncilView.View />
    case 'projects':
      return <ProjectsView.View />
    case 'assets':
      return <AssetsView.View />
    case 'computer':
      return <ComputerView.View />
    case 'skills':
      return <SkillsView.View />
    case 'memory':
      return <MemoryView.View />
    case 'connections':
      return <ConnectionsView.View />
    case 'security':
      return <SecurityView.View />
    case 'admin':
      return <AdminView.View onChange={() => void useAdmin.getState().load()} />
    case 'ultron':
      return <UltronView.View />
    case 'settings':
      return <SettingsView.View />
  }
}

async function loadEverything(): Promise<Recovery | null> {
  const [{ epoch, library, folders, filing, pictures, session, recovery }, assets] = await Promise.all([
    window.jay.library.load(),
    window.jay.assets.list(),
    useSystem.getState().loadSettings(),
    useAdmin.getState().load(),
    useAccount.getState().load()
  ])
  watchLook()
  startPersist(epoch, library)
  useFiling.getState().hydrate({ folders, filing, pictures })
  useChat.getState().hydrate(library.conversations)
  useMemory.getState().hydrate(library.memories)
  useAssets.getState().hydrate(assets)
  useProjects.getState().hydrate(library.projects)
  useCouncil.getState().hydrate(library.councils)
  useCad.getState().hydrate(library.designs)
  useComputer.getState().hydrate(await window.jay.computer.state())
  useSkills.getState().hydrate(await window.jay.skills.state())
  if (session) resumeSession(session)
  return recovery
}

/** Keeps spending up to date for whoever has opened Connections. */
function refreshSpending(): void {
  const { state, refresh } = useCloud.getState()
  if (state) void refresh()
}

/** Esc stops a reply, or ends the conversation when there is none. The other keys are the user's own, from Settings. */
function onShortcut(event: KeyboardEvent): void {
  if (event.key === 'Escape' && !event.defaultPrevented) {
    if (document.fullscreenElement) return void document.exitFullscreen()
    const chat = useChat.getState()
    if (chat.activeId || useSpeaker.getState().active) chat.stop()
    else if (useVoice.getState().talking) useVoice.getState().end()
    return
  }
  // While new keys are being chosen, they shouldn't do anything yet.
  if (event.defaultPrevented) return
  const shortcut = shortcutOf(event)
  const section = SECTIONS.find(({ id }) => `go:${id}` === shortcut)
  if (shortcut === 'mute') useVoice.getState().toggleMicrophone()
  else if (section && useSystem.getState().settings.setupDone) useUi.getState().go(section.id)
  else return
  event.preventDefault()
}

/** JAY for whoever is signed in. */
export function App(): React.JSX.Element | null {
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [recovery, setRecovery] = useState<Recovery | null>(null)
  const section = useUi((state) => state.section)
  const setupDone = useSystem((state) => state.settings.setupDone)
  const split = useSystem((state) => state.settings.split)
  const { load: loadStanding } = useAdmin.getState()
  const { refreshConnections, refreshTelemetry, updateSettings } = useSystem.getState()

  useEffect(() => {
    loadEverything().then(
      (what) => {
        setRecovery(what)
        setStatus('ready')
      },
      (error: unknown) => {
        console.error('Could not load saved data', error)
        setStatus('failed')
      }
    )
    const offEvents = window.jay.assistant.onEvent((event) => {
      useChat.getState().receive(event)
      if (event.type === 'done' || event.type === 'error') refreshSpending()
    })
    const offComputer = window.jay.computer.onEvent(({ state }) => useComputer.getState().hydrate(state))
    const offSkills = window.jay.skills.onEvent(useSkills.getState().receive)
    const offUltron = window.jay.ultron.onEvent(useUltron.getState().receive)
    void useUltron.getState().refresh()
    const offUpdate = window.jay.update.onEvent(useUpdate.getState().receive)
    void useUpdate.getState().load()
    const offCouncil = window.jay.council.onEvent((event) => {
      useCouncil.getState().receive(event)
      if (event.type === 'finish') refreshSpending()
    })
    const offDownloads = window.jay.provider.onDownload(useDownloads.getState().receive)
    const offVoice = window.jay.voice.onEvent(useVoice.getState().receive)
    const offVoiceFiles = window.jay.voice.onInstall(useVoiceFiles.getState().receive)
    const offMedia = window.jay.media.onState(useMedia.getState().receive)
    window.addEventListener('keydown', onShortcut)
    const flush = (): void => void flushPersist()
    window.addEventListener('pagehide', flush)
    return () => {
      offEvents()
      offCouncil()
      offComputer()
      offSkills()
      offUltron()
      offUpdate()
      offDownloads()
      offVoice()
      offVoiceFiles()
      offMedia()
      window.removeEventListener('keydown', onShortcut)
      window.removeEventListener('pagehide', flush)
    }
  }, [])
  useEffect(() => {
    if (status !== 'ready') return
    const stop = [watchSession(), watchPictures(), watchCloudCopy(), prepareQuietly(PREPARED)]
    return () => stop.forEach((end) => end())
  }, [status])
  usePolling(refreshTelemetry, TELEMETRY_INTERVAL_MS)
  usePolling(refreshConnections, CONNECTIONS_INTERVAL_MS)
  usePolling(loadStanding, STANDING_INTERVAL_MS)

  // Nothing is editable until saved work is loaded, so it can't be overwritten.
  if (status === 'loading') return null
  if (status === 'failed') {
    return (
      <p role="alert" className="drag grid h-full place-items-center p-10 text-center text-amber">
        JAY couldn’t load your saved work, so it stopped to keep it safe. Restart to try again.
      </p>
    )
  }

  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)]">
      <TitleBar />
      <div>
        <AppNotice />
        <UpdateNotice />
      </div>
      <main className="relative min-h-0">
        {recovery && <RecoveryNotice recovery={recovery} onClose={() => setRecovery(null)} />}
        {!setupDone && <SetupWizard.View />}
        <div inert={!setupDone} className="h-full">
          <SplitView
            value={split}
            defaultValue={DEFAULT_SETTINGS.split}
            onChange={(next) => void updateSettings({ split: next })}
            left={
              <div className="h-full pb-5 pl-5">
                <Boundary key={STAGES.has(section) ? 'stage' : section}>
                  <SectionView section={section} />
                </Boundary>
              </div>
            }
            right={
              <Boundary>
                <JayPanel />
              </Boundary>
            }
          />
        </div>
      </main>
    </div>
  )
}
