import type { UpdateView } from './update'
import type { AccountState, LoginId } from './account'
import type { CloudCopyResult, CloudCopyState, Credentials } from './cloudCopy'
import type { Activity, ComputerChange, ComputerEvent, ComputerReply, ComputerState, DocumentInfo, FileAction, InstalledApp, ScreenPicture, ScreenSource, Task } from './computer'
import type { BackupOpened, ExportWhat, Folder, HistoryKind, ItemRef, LibraryChange, LibraryLoad, LibraryOverview, LibraryReply, SearchHit, SessionMark, Version } from './library'
import type {
  AssistantEvent,
  AssistantRequest,
  CloudChange,
  CloudCheck,
  CloudState,
  CollectionName,
  DownloadEvent,
  Library,
  ProviderStatus,
  Settings,
  Telemetry,
  WindowAction
} from './types'
import type {
  Asset,
  AssetChange,
  AssetDetails,
  AssetFile,
  AssetLibrary,
  AssetReceipt,
  AssetReply,
  AssetUpload
} from './assets'
import type { CadBody, CadDesign, Clash, Cut, DrawnView, Measurement, Shifts, StepImport, Target } from './cad'
import type { CouncilEvent, CouncilRequest, CouncilSeating, CouncilSession } from './council'
import type { MeshResult, MeshStep, ToolId, ToolStatus, WorkReply } from './engineering'
import type { ForgeData, MachineDraft, MachineStatus, Recipe, SlicerChoices, SlicerPrinter, StartCheck, ToolPath } from './forge'
import type { MediaItem, MediaReply, MediaRequest, MediaState, PackId } from './media'
import type { Access, Billing, PlanChoice, SoldPlan } from './plans'
import type { TeamAction, TeamState } from './team'
import type { OnlineEvent, OnlineSession, ServerStatus } from './online'
import type { AdminAction, AdminEvent, AdminOverview, Standing, UserFilter, UserPage } from './admin'
import type { CloudProviderId } from './providers'
import type { AuthState, Entered, NamedEvent, Policy, Role, SecurityOverview } from './security'
import type { EditRequest, InventRequest, PackageUpdate, PickedFile, RunRequest, SkillChange, SkillRun, SkillsEvent, SkillsState } from './skills'
import type { InvestigateRequest, Problem, RecoveryNote, UltronEvent, UltronState, WindowReport } from './ultron'
import type {
  ListenMode,
  Sound,
  SpeakRequest,
  VoiceDownload,
  VoiceEvent,
  VoiceFileId,
  VoiceStatus
} from './voice'

/** Every channel that crosses the process boundary. Add new ones here first. */
export const IPC = {
  assistantSend: 'assistant:send',
  assistantCancel: 'assistant:cancel',
  assistantEvent: 'assistant:event',
  councilRun: 'council:run',
  councilCombine: 'council:combine',
  councilEstimate: 'council:estimate',
  councilCancel: 'council:cancel',
  councilEvent: 'council:event',
  providerStatus: 'provider:status',
  modelDownload: 'model:download',
  modelDownloadCancel: 'model:download-cancel',
  modelDownloadEvent: 'model:download-event',
  cloudState: 'cloud:state',
  cloudConnect: 'cloud:connect',
  cloudTest: 'cloud:test',
  cloudDisconnect: 'cloud:disconnect',
  cloudChange: 'cloud:change',
  voiceStatus: 'voice:status',
  voiceListen: 'voice:listen',
  voiceSound: 'voice:sound',
  voiceEvent: 'voice:event',
  voiceSpeak: 'voice:speak',
  voiceInstall: 'voice:install',
  voiceInstallCancel: 'voice:install-cancel',
  voiceInstallEvent: 'voice:install-event',
  voiceRemove: 'voice:remove',
  libraryLoad: 'library:load',
  librarySave: 'library:save',
  librarySession: 'library:session',
  libraryFolders: 'library:folders',
  libraryFile: 'library:file',
  libraryPicture: 'library:picture',
  libraryVersions: 'library:versions',
  libraryVersion: 'library:version',
  libraryKeep: 'library:keep-version',
  libraryRemoveVersion: 'library:remove-version',
  libraryRestore: 'library:restore',
  libraryPurge: 'library:purge',
  libraryWipe: 'library:wipe',
  librarySearch: 'library:search',
  libraryOverview: 'library:overview',
  libraryExport: 'library:export',
  libraryReveal: 'library:reveal',
  backupMake: 'backup:make',
  backupRestore: 'backup:restore',
  backupRemove: 'backup:remove',
  backupSave: 'backup:save',
  backupOpen: 'backup:open',
  assetsList: 'assets:list',
  assetsAdd: 'assets:add',
  assetsFinish: 'assets:finish',
  assetsRead: 'assets:read',
  assetsChange: 'assets:change',
  assetsFolders: 'assets:folders',
  assetsRemove: 'assets:remove',
  assetsSave: 'assets:save',
  toolsStatus: 'tools:status',
  toolsChoose: 'tools:choose',
  toolsForget: 'tools:forget',
  toolsCancel: 'tools:cancel',
  toolsMesh: 'tools:mesh',
  cadBuild: 'cad:build',
  cadMeasure: 'cad:measure',
  cadClashes: 'cad:clashes',
  cadDraw: 'cad:draw',
  cadExport: 'cad:export',
  cadImport: 'cad:import',
  forgeData: 'forge:data',
  forgeAdd: 'forge:add',
  forgeChange: 'forge:change',
  forgeRemove: 'forge:remove',
  forgeConnect: 'forge:connect',
  forgeAsk: 'forge:ask',
  forgeCancelAsk: 'forge:cancel-ask',
  forgeForget: 'forge:forget',
  forgeStatuses: 'forge:statuses',
  forgePrinters: 'forge:printers',
  forgeChoices: 'forge:choices',
  forgePrepare: 'forge:prepare',
  forgeCancelPrepare: 'forge:cancel-prepare',
  forgeOpen: 'forge:open',
  forgePath: 'forge:path',
  forgeFile: 'forge:file',
  forgeRemoveJob: 'forge:remove-job',
  forgeStart: 'forge:start',
  forgeAct: 'forge:act',
  forgeSetPace: 'forge:set-pace',
  forgeFindCamera: 'forge:find-camera',
  forgeAllowCamera: 'forge:allow-camera',
  forgePicture: 'forge:picture',
  computerState: 'computer:state',
  computerEvent: 'computer:event',
  computerApps: 'computer:apps',
  computerChange: 'computer:change',
  computerAddFolder: 'computer:add-folder',
  computerDecide: 'computer:decide',
  computerAct: 'computer:act',
  computerPick: 'computer:pick-documents',
  computerActivity: 'computer:activity',
  computerClear: 'computer:clear-activity',
  computerUndo: 'computer:undo',
  screenSources: 'screen:sources',
  screenLook: 'screen:look',
  screenShare: 'screen:share',
  screenGlance: 'screen:glance',
  skillsState: 'skills:state',
  skillsEvent: 'skills:event',
  skillsInvent: 'skills:invent',
  skillsEdit: 'skills:edit',
  skillsUpdate: 'skills:update',
  skillsUpdates: 'skills:updates',
  skillsStop: 'skills:stop',
  skillsDiscard: 'skills:discard',
  skillsInstall: 'skills:install',
  skillsChange: 'skills:change',
  skillsRun: 'skills:run',
  skillsPick: 'skills:pick',
  skillsSave: 'skills:save',
  ultronFault: 'ultron:fault',
  ultronReady: 'ultron:ready',
  ultronNote: 'ultron:note',
  ultronSeen: 'ultron:seen',
  ultronState: 'ultron:state',
  ultronEvent: 'ultron:event',
  ultronInvestigate: 'ultron:investigate',
  ultronStop: 'ultron:stop',
  ultronTest: 'ultron:test',
  ultronInstall: 'ultron:install',
  ultronUndo: 'ultron:undo',
  ultronDecline: 'ultron:decline',
  ultronRestore: 'ultron:restore',
  ultronRestart: 'ultron:restart',
  ultronMark: 'ultron:mark',
  ultronForget: 'ultron:forget',
  ultronReport: 'ultron:report',
  ultronSave: 'ultron:save',
  mediaState: 'media:state',
  mediaMake: 'media:make',
  mediaCancel: 'media:cancel',
  mediaInstall: 'media:install',
  mediaInstallCancel: 'media:install-cancel',
  mediaRemovePack: 'media:remove-pack',
  mediaPreview: 'media:preview',
  mediaContent: 'media:content',
  mediaRemove: 'media:remove',
  mediaSave: 'media:save',
  mediaEvent: 'media:event',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  summonTaken: 'settings:summon-taken',
  planAccess: 'plan:access',
  adminStanding: 'admin:standing',
  adminRefresh: 'admin:refresh',
  adminClaim: 'admin:claim',
  adminOverview: 'admin:overview',
  adminUsers: 'admin:users',
  adminLog: 'admin:log',
  adminSecurity: 'admin:security',
  adminStatus: 'admin:status',
  adminAct: 'admin:act',
  updateState: 'update:state',
  updateLook: 'update:look',
  updateInstall: 'update:install',
  updateSeen: 'update:seen',
  updateEvent: 'update:event',
  copyState: 'copy:state',
  accountState: 'account:state',
  accountLogins: 'account:logins',
  accountSignIn: 'account:sign-in',
  accountSignInWith: 'account:sign-in-with',
  accountCancel: 'account:cancel',
  accountForgot: 'account:forgot',
  accountPassword: 'account:password',
  accountConfirm: 'account:confirm',
  accountSessions: 'account:sessions',
  accountEndSession: 'account:end-session',
  accountSignOutAll: 'account:sign-out-all',
  authState: 'auth:state',
  authRegister: 'auth:register',
  authSignIn: 'auth:sign-in',
  authRecover: 'auth:recover',
  authForgot: 'auth:forgot',
  authNewPassword: 'auth:new-password',
  authBring: 'auth:bring',
  authCancel: 'auth:cancel',
  authSignOut: 'auth:sign-out',
  authEnding: 'auth:ending',
  authFlushed: 'auth:flushed',
  authPassword: 'auth:password',
  authCode: 'auth:code',
  authProve: 'auth:prove',
  authActivity: 'auth:activity',
  authDelete: 'auth:delete',
  securityOverview: 'security:overview',
  securityRole: 'security:role',
  securityRemove: 'security:remove',
  securityAllow: 'security:allow',
  securityPolicy: 'security:policy',
  securitySee: 'security:see',
  accountSignOut: 'account:sign-out',
  accountChoose: 'account:choose',
  accountBuy: 'account:buy',
  accountManage: 'account:manage',
  accountTeam: 'account:team',
  copySignOut: 'copy:sign-out',
  copySync: 'copy:sync',
  copyErase: 'copy:erase',
  telemetryRead: 'telemetry:read',
  windowAction: 'window:action'
} as const

/** The only surface the renderer sees, exposed as `window.jay`. */
export interface JayApi {
  platform: string
  assistant: {
    send(request: AssistantRequest): Promise<void>
    cancel(requestId: string): Promise<void>
    onEvent(listener: (event: AssistantEvent) => void): () => void
  }
  council: {
    run(request: CouncilRequest): Promise<void>
    /** Writes the final answer again from what the council already said. */
    combine(session: CouncilSession): Promise<void>
    /** What a council usually costs in US dollars. Null when a price is unknown. */
    estimate(seating: CouncilSeating): Promise<number | null>
    cancel(councilId: string): Promise<void>
    onEvent(listener: (event: CouncilEvent) => void): () => void
  }
  provider: {
    status(): Promise<ProviderStatus>
    /** Asks Ollama to fetch a model. Progress arrives through onDownload. */
    download(model: string): Promise<void>
    cancelDownload(): Promise<void>
    onDownload(listener: (event: DownloadEvent) => void): () => void
  }
  /** Paid services. There is no call that takes or returns an API key. */
  cloud: {
    state(): Promise<CloudState>
    /** The main process reads the key from the clipboard itself. */
    connect(provider: CloudProviderId): Promise<CloudCheck>
    test(provider: CloudProviderId): Promise<CloudCheck>
    disconnect(provider: CloudProviderId): Promise<CloudState>
    change(change: CloudChange): Promise<CloudState>
  }
  voice: {
    status(): Promise<VoiceStatus>
    listen(mode: ListenMode): Promise<void>
    /** Passes on the next piece of the microphone's sound: mono, 16 kHz. */
    sound(samples: Float32Array): void
    onEvent(listener: (event: VoiceEvent) => void): () => void
    /** Turns one sentence into sound with a Piper voice. */
    speak(request: SpeakRequest): Promise<Sound>
    /** Downloads a speech model or voice. Resolves to false when it was cancelled. */
    install(id: VoiceFileId): Promise<boolean>
    cancelInstall(): Promise<void>
    onInstall(listener: (progress: VoiceDownload) => void): () => void
    remove(id: VoiceFileId): Promise<void>
  }
  library: {
    load(): Promise<LibraryLoad>
    /** Saves what changed. It is on the disk once this is done. */
    save<Name extends CollectionName>(change: LibraryChange<Name>): Promise<void>
    setSession(mark: SessionMark): Promise<void>
    setFolders(folders: Folder[]): Promise<void>
    file(items: ItemRef[], folder: string | null): Promise<void>
    /** A small WebP picture. `at` is the `updatedAt` of what it shows. */
    setPicture(item: ItemRef, picture: Uint8Array<ArrayBuffer>, at: number): Promise<void>
    versions(item: ItemRef): Promise<LibraryReply<Version[]>>
    /** The work as it was in that version. */
    version(number: number): Promise<LibraryReply<Library[HistoryKind][number]>>
    /** Null for one that JAY keeps by itself. */
    keepVersion(item: ItemRef, label: string | null): Promise<LibraryReply<Version[]>>
    removeVersion(number: number): Promise<LibraryReply<null>>
    /** Out of the bin again. */
    restore(item: ItemRef): Promise<LibraryReply<Library[CollectionName][number]>>
    /** For good, also in the backups. */
    purge(items: ItemRef[]): Promise<LibraryReply<null>>
    /** The main process asks first. False when the user said no. Otherwise the window loads again. */
    wipe(what: CollectionName | 'all'): Promise<LibraryReply<boolean>>
    search(query: string): Promise<SearchHit[]>
    overview(): Promise<LibraryOverview>
    /** Asks where to save it. False when the user cancelled. */
    export(what: ExportWhat): Promise<LibraryReply<boolean>>
    backUp(): Promise<LibraryReply<null>>
    /** Goes back to a backup and opens JAY again with it. */
    goBackTo(name: string): Promise<LibraryReply<null>>
    removeBackup(name: string): Promise<LibraryReply<null>>
    /** A full backup, with all 3D models, to a place the user picks. */
    saveBackup(): Promise<LibraryReply<boolean>>
    /** Called again with the password or recovery code when the answer was `locked`. */
    openBackup(secret?: string): Promise<LibraryReply<BackupOpened>>
    /** Opens the folder with the library. */
    reveal(): Promise<void>
  }
  /** Pictures and videos made on this computer. */
  media: {
    state(): Promise<MediaState>
    /** Resolves when it is done, which can take hours. */
    make(request: MediaRequest): Promise<MediaReply<MediaItem>>
    cancel(): Promise<void>
    /** False when the user stopped it. */
    install(pack: PackId): Promise<MediaReply<boolean>>
    cancelInstall(): Promise<void>
    removePack(pack: PackId): Promise<MediaReply<null>>
    /** A small JPEG or WebP. */
    preview(id: string): Promise<MediaReply<Uint8Array<ArrayBuffer>>>
    /** The PNG or WebM itself. */
    content(id: string): Promise<MediaReply<Uint8Array<ArrayBuffer>>>
    remove(id: string): Promise<MediaReply<null>>
    /** Asks where to save it. False when the user cancelled. */
    save(id: string): Promise<MediaReply<boolean>>
    onState(listener: (state: MediaState) => void): () => void
  }
  /** Imported 3D models. The window hands over bytes and never learns where files are. */
  assets: {
    list(): Promise<AssetLibrary>
    /** Checks and stores the files. Follow with `finish`, or with `remove` when they can't be opened. */
    add(upload: AssetUpload): Promise<AssetReply<AssetReceipt>>
    finish(details: AssetDetails): Promise<AssetReply<Asset>>
    read(id: string): Promise<AssetReply<AssetFile[]>>
    change(change: AssetChange): Promise<AssetLibrary>
    setFolders(folders: string[]): Promise<AssetLibrary>
    remove(id: string): Promise<AssetLibrary>
    /** Shows the original file in the system's file manager. */
    /** Asks where, then writes the original files there exactly as they came. False when the user said no. */
    saveOriginal(id: string): Promise<AssetReply<boolean>>
  }
  /** Blender and OrcaSlicer, when the user has them. Each job runs in a program of its own. */
  tools: {
    /** `fresh` looks again instead of using what is known. */
    status(fresh?: boolean): Promise<ToolStatus[]>
    /** Opens the system's file dialog. The window can't name a program itself. */
    choose(tool: ToolId): Promise<ToolStatus[]>
    forget(tool: ToolId): Promise<ToolStatus[]>
    cancel(tool: ToolId): Promise<void>
    /** Changes triangle models with Blender. They go in and come out as binary STL in millimetres. */
    mesh(step: MeshStep, meshes: Uint8Array[]): Promise<WorkReply<MeshResult>>
  }
  /** JAY’s own exact CAD. A design is data, see `shared/cad.ts`. */
  cad: {
    build(design: CadDesign, cut: Cut | null): Promise<WorkReply<CadBody[]>>
    /** `cut` is the section the picks were made in. */
    measure(design: CadDesign, cut: Cut | null, targets: [Target, Target]): Promise<WorkReply<Measurement>>
    clashes(design: CadDesign): Promise<WorkReply<Clash[]>>
    draw(design: CadDesign, cut: Cut | null, shifts: Shifts): Promise<WorkReply<DrawnView[]>>
    exportStep(design: CadDesign): Promise<WorkReply<Uint8Array<ArrayBuffer>>>
    importStep(bytes: Uint8Array): Promise<WorkReply<StepImport>>
  }
  /** Machines and the files made for them, see `shared/forge.ts`. */
  forge: {
    data(): Promise<WorkReply<ForgeData>>
    add(machine: MachineDraft): Promise<WorkReply<ForgeData>>
    change(id: string, machine: MachineDraft): Promise<WorkReply<ForgeData>>
    remove(id: string): Promise<WorkReply<ForgeData>>
    /** The main process reads the key from the clipboard itself, as for paid services. */
    connect(id: string): Promise<WorkReply<ForgeData>>
    /** The owner says yes in OctoPrint itself. */
    ask(id: string): Promise<WorkReply<ForgeData>>
    cancelAsk(): Promise<WorkReply<void>>
    forget(id: string): Promise<WorkReply<ForgeData>>
    statuses(): Promise<WorkReply<MachineStatus[]>>
    printers(): Promise<WorkReply<SlicerPrinter[]>>
    choices(printer: string): Promise<WorkReply<SlicerChoices>>
    /** Makes a file for one machine from a binary STL in millimetres, Z up. */
    prepare(request: { machine: string; name: string; recipe: Recipe; stl: Uint8Array }): Promise<WorkReply<ForgeData>>
    cancelPrepare(): Promise<WorkReply<void>>
    /** Checks a file from elsewhere, such as from CAM software. */
    open(machine: string, name: string, file: Uint8Array): Promise<WorkReply<ForgeData>>
    /** The path of the tool, read from the file itself. */
    path(job: string): Promise<WorkReply<ToolPath>>
    file(job: string): Promise<WorkReply<Uint8Array<ArrayBuffer>>>
    removeJob(job: string): Promise<WorkReply<ForgeData>>
    /** Real machines start only after a person said yes in a dialog that the window can’t reach. */
    start(request: { machine: string; job?: string; program?: string; checks: StartCheck[] }): Promise<WorkReply<ForgeData>>
    /** `press` and `release` exist only for simulated machines. */
    act(id: string, action: 'pause' | 'resume' | 'stop' | 'press' | 'release'): Promise<WorkReply<ForgeData>>
    setPace(id: string, pace: number): Promise<WorkReply<void>>
    /** Where the machine says its camera is. Seeing it still has to be allowed. */
    findCamera(id: string): Promise<WorkReply<string>>
    allowCamera(id: string, address: string): Promise<WorkReply<ForgeData>>
    /** One picture from a camera the user allowed. The window never learns how to reach it. */
    picture(id: string): Promise<WorkReply<Uint8Array<ArrayBuffer>>>
  }
  /** Apps, files, reminders and the screen. The window can ask and answer, but never names a path or a program. */
  /** Skills JAY makes for itself. Installing one asks in a dialog of the operating system. */
  skills: {
    state(): Promise<SkillsState>
    /** Returns the id of the work that started. */
    invent(request: InventRequest): Promise<WorkReply<string>>
    edit(request: EditRequest): Promise<WorkReply<string>>
    /** Tests a skill with the newest versions of its packages. */
    update(id: string): Promise<WorkReply<string>>
    updates(id: string): Promise<WorkReply<PackageUpdate[]>>
    stop(): Promise<void>
    discard(id: string): Promise<WorkReply<null>>
    /** The id of the skill, or null when the user said no. */
    install(invention: string): Promise<WorkReply<string | null>>
    /** False when the user said no. */
    change(change: SkillChange): Promise<WorkReply<boolean>>
    run(request: RunRequest): Promise<WorkReply<SkillRun>>
    pick(): Promise<WorkReply<PickedFile | null>>
    save(ref: string): Promise<WorkReply<boolean>>
    onEvent(listener: (event: SkillsEvent) => void): () => void
  }
  computer: {
    state(): Promise<ComputerState>
    apps(): Promise<ComputerReply<InstalledApp[]>>
    change(change: ComputerChange): Promise<ComputerReply<null>>
    /** Opens the system's folder dialog. False when the user cancelled. */
    addFolder(change: boolean): Promise<ComputerReply<boolean>>
    /** Answers an offer. The main process kept what it is about. */
    decide(id: string, yes: boolean): Promise<Task>
    act(ref: string, action: FileAction): Promise<ComputerReply<null>>
    pickDocuments(): Promise<ComputerReply<DocumentInfo[]>>
    activity(): Promise<Activity[]>
    clearActivity(): Promise<ComputerReply<null>>
    undo(id: string): Promise<ComputerReply<null>>
    screens(): Promise<ComputerReply<ScreenSource[]>>
    look(id: string): Promise<ComputerReply<ScreenPicture>>
    /** Null ends it. */
    share(id: string | null): Promise<ComputerReply<null>>
    glance(): Promise<ComputerReply<ScreenPicture | null>>
    onEvent(listener: (event: ComputerEvent) => void): () => void
  }
  /** JAY's own health and repairs. Only the first four answer without an administrator. */
  ultron: {
    /** Something in the window broke. */
    fault(report: WindowReport): void
    /** The window came up and answers. */
    ready(): Promise<void>
    /** What JAY put back by itself at the start, until `seen`. */
    note(): Promise<RecoveryNote | null>
    seen(): Promise<void>
    state(): Promise<WorkReply<UltronState>>
    onEvent(listener: (event: UltronEvent) => void): () => void
    /** The id of the repair that started. */
    investigate(request: InvestigateRequest): Promise<WorkReply<string>>
    stop(): Promise<WorkReply<void>>
    /** These four ask in a dialog of the operating system first. False when the user said no. */
    test(id: string): Promise<WorkReply<boolean>>
    install(id: string): Promise<WorkReply<boolean>>
    undo(id: string): Promise<WorkReply<boolean>>
    /** Goes back to the last build that is known to work. */
    restore(): Promise<WorkReply<boolean>>
    restart(): Promise<WorkReply<void>>
    decline(id: string): Promise<WorkReply<void>>
    mark(id: string, state: Problem['state']): Promise<WorkReply<void>>
    /** Clears problems that are fixed or ignored. */
    forget(): Promise<WorkReply<void>>
    /** Markdown about a problem or a repair. */
    report(id: string): Promise<WorkReply<{ name: string; text: string }>>
    /** Asks where to save it. */
    save(id: string): Promise<WorkReply<boolean>>
  }
  /** Newer versions of JAY itself. */
  update: {
    state(): Promise<UpdateView>
    /** Asks the server, and fetches what is new. */
    look(): Promise<UpdateView>
    /** Restarts JAY with the version that is ready. */
    install(): Promise<void>
    /** The message about going back was read. */
    seen(): Promise<void>
    onEvent(listener: (view: UpdateView) => void): () => void
  }
  /** The library's copy in the user's Supabase account. It needs the user’s account. */
  cloudCopy: {
    state(): Promise<WorkReply<CloudCopyState>>
    signOut(): Promise<WorkReply<CloudCopyState>>
    sync(): Promise<WorkReply<CloudCopyResult>>
    /** Asks in a system dialog. False when the user said no. */
    erase(): Promise<WorkReply<boolean>>
  }
  settings: {
    get(): Promise<Settings>
    update(patch: Partial<Settings>): Promise<Settings>
    /** Whether another program already has the shortcut that brings JAY to the front. */
    summonTaken(): Promise<boolean>
  }
  /** The account on this computer. Until somebody is signed in, nothing else in this list answers. */
  auth: {
    state(): Promise<AuthState>
    /** `online` also makes an account on JAY's server, for signing in on other computers. */
    register(entrance: { email: string; password: string; remember: boolean; online: boolean }): Promise<WorkReply<Entered>>
    signIn(entrance: { email: string; password: string; remember: boolean }): Promise<WorkReply<Entered>>
    recover(recovery: { email: string; code: string; password: string; remember: boolean }): Promise<WorkReply<Entered>>
    /** Sends an email and waits for up to 15 minutes until its link was opened on this computer. */
    forgot(who: { email: string; remember: boolean }): Promise<WorkReply<Entered>>
    /** After `forgot`. */
    newPassword(password: string): Promise<WorkReply<Entered>>
    /** This computer's old password or recovery code, after the password changed on another one. */
    bring(old: string): Promise<WorkReply<Entered>>
    cancel(): Promise<WorkReply<Entered>>
    /** Save first. The window starts over afterwards. */
    signOut(): Promise<void>
    /** JAY is about to sign out by itself. Save, then call `flushed`. */
    onEnding(listener: () => void): () => void
    flushed(): Promise<void>
    /** The online password too, for whoever has one for both. `notice` says what came of that. */
    changePassword(change: { password: string; next: string }): Promise<WorkReply<{ state: AuthState; notice: string }>>
    renewCode(password: string): Promise<WorkReply<{ state: AuthState; code: string }>>
    /** For an administrator, after the computer's key was lost. */
    prove(code: string): Promise<WorkReply<AuthState>>
    activity(): Promise<WorkReply<NamedEvent[]>>
    /** Asks in a system dialog. False when the user said no. */
    deleteAccount(password: string): Promise<WorkReply<boolean>>
  }
  /** For administrators. The main process checks the role every time. */
  security: {
    overview(): Promise<WorkReply<SecurityOverview>>
    setRole(change: { id: string; role: Role; password: string }): Promise<WorkReply<SecurityOverview>>
    /** Asks in a system dialog too. */
    removeAccount(removal: { id: string; password: string }): Promise<WorkReply<SecurityOverview>>
    /** Ends a pause after too many wrong passwords. */
    allowAgain(id: string): Promise<WorkReply<SecurityOverview>>
    setPolicy(change: { policy: Policy; password: string }): Promise<WorkReply<SecurityOverview>>
    /** Marks the alerts as read. */
    see(): Promise<WorkReply<SecurityOverview>>
  }
  /** The user's online account. The window sends a password but never gets a sign-in back. */
  account: {
    state(): Promise<WorkReply<AccountState>>
    /** The services that are switched on. Asks the server. */
    logins(): Promise<WorkReply<LoginId[]>>
    signIn(credentials: Credentials): Promise<WorkReply<AccountState>>
    /** Opens the user's browser and waits for up to five minutes. */
    signInWith(login: LoginId): Promise<WorkReply<AccountState>>
    /** Sends an email and waits for up to 15 minutes until its link was opened on this computer. */
    forgot(email: string): Promise<WorkReply<AccountState>>
    /** Without the old one only right after `forgot`. */
    setPassword(change: { password: string; next: string }): Promise<WorkReply<AccountState>>
    /** Like `forgot`, to show that the address is theirs. */
    confirm(): Promise<WorkReply<AccountState>>
    sessions(): Promise<WorkReply<OnlineSession[]>>
    endSession(id: string): Promise<WorkReply<OnlineSession[]>>
    signOutEverywhere(): Promise<WorkReply<AccountState>>
    cancel(): Promise<void>
    signOut(): Promise<WorkReply<AccountState>>
    /** Picks a plan. Nothing is ever charged for it. */
    choose(choice: Pick<PlanChoice, 'plan' | 'billing'>): Promise<WorkReply<AccountState>>
    /** Opens Stripe's page in the browser and waits for the payment. False when it didn't come. */
    buy(order: { plan: SoldPlan; billing: Billing }): Promise<WorkReply<boolean>>
    /** Opens Stripe's page for changing and cancelling. */
    manage(): Promise<WorkReply<void>>
    /** Looks at the team someone shares Enterprise with, or changes it. */
    team(action: TeamAction): Promise<WorkReply<TeamState>>
  }
  /** JAY's own administration, for online accounts. The database refuses whoever isn't an administrator. */
  admin: {
    /** What the server last said about whoever is signed in online. */
    standing(): Promise<Standing | null>
    refresh(): Promise<WorkReply<Standing | null>>
    /** Makes them the owner, with a code from the Supabase dashboard. */
    claim(claim: { code: string; password: string }): Promise<WorkReply<Standing | null>>
    overview(): Promise<WorkReply<AdminOverview>>
    users(question: { search: string; filter: UserFilter; offset: number }): Promise<WorkReply<UserPage>>
    /** Older than this one. Null starts with the newest. */
    log(before: number | null): Promise<WorkReply<AdminEvent[]>>
    /** Sign-ins of all accounts, and what went wrong with them. */
    security(before: number | null): Promise<WorkReply<OnlineEvent[]>>
    status(): Promise<WorkReply<ServerStatus>>
    act(request: { action: AdminAction; password: string }): Promise<WorkReply<AdminOverview>>
  }
  /** What the user's plan includes. */
  plan: { access(): Promise<Access> }
  telemetry: { read(): Promise<Telemetry> }
  window: { action(action: WindowAction): Promise<void> }
}
