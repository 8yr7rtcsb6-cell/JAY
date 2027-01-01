import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type JayApi } from '@shared/ipc'
import type { MediaState } from '@shared/media'
import type { UpdateView } from '@shared/update'
import type { ComputerEvent } from '@shared/computer'
import type { SkillsEvent } from '@shared/skills'
import type { CouncilEvent } from '@shared/council'
import type { AssistantEvent, DownloadEvent } from '@shared/types'
import type { UltronEvent } from '@shared/ultron'
import type { VoiceDownload, VoiceEvent } from '@shared/voice'

function subscribe<Event>(channel: string, listener: (event: Event) => void): () => void {
  const handler = (_: IpcRendererEvent, event: Event): void => listener(event)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

const api: JayApi = {
  platform: process.platform,
  assistant: {
    send: (request) => ipcRenderer.invoke(IPC.assistantSend, request),
    cancel: (requestId) => ipcRenderer.invoke(IPC.assistantCancel, requestId),
    onEvent: (listener) => subscribe<AssistantEvent>(IPC.assistantEvent, listener)
  },
  council: {
    run: (request) => ipcRenderer.invoke(IPC.councilRun, request),
    combine: (session) => ipcRenderer.invoke(IPC.councilCombine, session),
    estimate: (seating) => ipcRenderer.invoke(IPC.councilEstimate, seating),
    cancel: (councilId) => ipcRenderer.invoke(IPC.councilCancel, councilId),
    onEvent: (listener) => subscribe<CouncilEvent>(IPC.councilEvent, listener)
  },
  provider: {
    status: () => ipcRenderer.invoke(IPC.providerStatus),
    download: (model) => ipcRenderer.invoke(IPC.modelDownload, model),
    cancelDownload: () => ipcRenderer.invoke(IPC.modelDownloadCancel),
    onDownload: (listener) => subscribe<DownloadEvent>(IPC.modelDownloadEvent, listener)
  },
  cloud: {
    state: () => ipcRenderer.invoke(IPC.cloudState),
    connect: (provider) => ipcRenderer.invoke(IPC.cloudConnect, provider),
    test: (provider) => ipcRenderer.invoke(IPC.cloudTest, provider),
    disconnect: (provider) => ipcRenderer.invoke(IPC.cloudDisconnect, provider),
    change: (change) => ipcRenderer.invoke(IPC.cloudChange, change)
  },
  voice: {
    status: () => ipcRenderer.invoke(IPC.voiceStatus),
    listen: (mode) => ipcRenderer.invoke(IPC.voiceListen, mode),
    sound: (samples) => ipcRenderer.send(IPC.voiceSound, samples),
    onEvent: (listener) => subscribe<VoiceEvent>(IPC.voiceEvent, listener),
    speak: (request) => ipcRenderer.invoke(IPC.voiceSpeak, request),
    install: (id) => ipcRenderer.invoke(IPC.voiceInstall, id),
    cancelInstall: () => ipcRenderer.invoke(IPC.voiceInstallCancel),
    onInstall: (listener) => subscribe<VoiceDownload>(IPC.voiceInstallEvent, listener),
    remove: (id) => ipcRenderer.invoke(IPC.voiceRemove, id)
  },
  media: {
    state: () => ipcRenderer.invoke(IPC.mediaState),
    make: (request) => ipcRenderer.invoke(IPC.mediaMake, request),
    cancel: () => ipcRenderer.invoke(IPC.mediaCancel),
    install: (pack) => ipcRenderer.invoke(IPC.mediaInstall, pack),
    cancelInstall: () => ipcRenderer.invoke(IPC.mediaInstallCancel),
    removePack: (pack) => ipcRenderer.invoke(IPC.mediaRemovePack, pack),
    preview: (id) => ipcRenderer.invoke(IPC.mediaPreview, id),
    content: (id) => ipcRenderer.invoke(IPC.mediaContent, id),
    remove: (id) => ipcRenderer.invoke(IPC.mediaRemove, id),
    save: (id) => ipcRenderer.invoke(IPC.mediaSave, id),
    onState: (listener) => subscribe<MediaState>(IPC.mediaEvent, listener)
  },
  library: {
    load: () => ipcRenderer.invoke(IPC.libraryLoad),
    save: (change) => ipcRenderer.invoke(IPC.librarySave, change),
    setSession: (mark) => ipcRenderer.invoke(IPC.librarySession, mark),
    setFolders: (folders) => ipcRenderer.invoke(IPC.libraryFolders, folders),
    file: (items, folder) => ipcRenderer.invoke(IPC.libraryFile, { items, folder }),
    setPicture: (item, picture, at) => ipcRenderer.invoke(IPC.libraryPicture, { item, picture, at }),
    versions: (item) => ipcRenderer.invoke(IPC.libraryVersions, item),
    version: (number) => ipcRenderer.invoke(IPC.libraryVersion, number),
    keepVersion: (item, label) => ipcRenderer.invoke(IPC.libraryKeep, { item, label }),
    removeVersion: (number) => ipcRenderer.invoke(IPC.libraryRemoveVersion, number),
    restore: (item) => ipcRenderer.invoke(IPC.libraryRestore, item),
    purge: (items) => ipcRenderer.invoke(IPC.libraryPurge, items),
    wipe: (what) => ipcRenderer.invoke(IPC.libraryWipe, what),
    search: (query) => ipcRenderer.invoke(IPC.librarySearch, query),
    overview: () => ipcRenderer.invoke(IPC.libraryOverview),
    export: (what) => ipcRenderer.invoke(IPC.libraryExport, what),
    backUp: () => ipcRenderer.invoke(IPC.backupMake),
    goBackTo: (name) => ipcRenderer.invoke(IPC.backupRestore, name),
    removeBackup: (name) => ipcRenderer.invoke(IPC.backupRemove, name),
    saveBackup: () => ipcRenderer.invoke(IPC.backupSave),
    openBackup: (secret) => ipcRenderer.invoke(IPC.backupOpen, secret),
    reveal: () => ipcRenderer.invoke(IPC.libraryReveal)
  },
  assets: {
    list: () => ipcRenderer.invoke(IPC.assetsList),
    add: (upload) => ipcRenderer.invoke(IPC.assetsAdd, upload),
    finish: (details) => ipcRenderer.invoke(IPC.assetsFinish, details),
    read: (id) => ipcRenderer.invoke(IPC.assetsRead, id),
    change: (change) => ipcRenderer.invoke(IPC.assetsChange, change),
    setFolders: (folders) => ipcRenderer.invoke(IPC.assetsFolders, folders),
    remove: (id) => ipcRenderer.invoke(IPC.assetsRemove, id),
    saveOriginal: (id) => ipcRenderer.invoke(IPC.assetsSave, id)
  },
  tools: {
    status: (fresh) => ipcRenderer.invoke(IPC.toolsStatus, fresh === true),
    choose: (tool) => ipcRenderer.invoke(IPC.toolsChoose, tool),
    forget: (tool) => ipcRenderer.invoke(IPC.toolsForget, tool),
    cancel: (tool) => ipcRenderer.invoke(IPC.toolsCancel, tool),
    mesh: (step, meshes) => ipcRenderer.invoke(IPC.toolsMesh, { step, meshes })
  },
  cad: {
    build: (design, cut) => ipcRenderer.invoke(IPC.cadBuild, { design, cut }),
    measure: (design, cut, targets) => ipcRenderer.invoke(IPC.cadMeasure, { design, cut, targets }),
    clashes: (design) => ipcRenderer.invoke(IPC.cadClashes, design),
    draw: (design, cut, shifts) => ipcRenderer.invoke(IPC.cadDraw, { design, cut, shifts }),
    exportStep: (design) => ipcRenderer.invoke(IPC.cadExport, design),
    importStep: (bytes) => ipcRenderer.invoke(IPC.cadImport, bytes)
  },
  forge: {
    data: () => ipcRenderer.invoke(IPC.forgeData),
    add: (machine) => ipcRenderer.invoke(IPC.forgeAdd, machine),
    change: (id, machine) => ipcRenderer.invoke(IPC.forgeChange, { id, machine }),
    remove: (id) => ipcRenderer.invoke(IPC.forgeRemove, id),
    connect: (id) => ipcRenderer.invoke(IPC.forgeConnect, id),
    ask: (id) => ipcRenderer.invoke(IPC.forgeAsk, id),
    cancelAsk: () => ipcRenderer.invoke(IPC.forgeCancelAsk),
    forget: (id) => ipcRenderer.invoke(IPC.forgeForget, id),
    statuses: () => ipcRenderer.invoke(IPC.forgeStatuses),
    printers: () => ipcRenderer.invoke(IPC.forgePrinters),
    choices: (printer) => ipcRenderer.invoke(IPC.forgeChoices, printer),
    prepare: (request) => ipcRenderer.invoke(IPC.forgePrepare, request),
    cancelPrepare: () => ipcRenderer.invoke(IPC.forgeCancelPrepare),
    open: (machine, name, file) => ipcRenderer.invoke(IPC.forgeOpen, { machine, name, file }),
    path: (job) => ipcRenderer.invoke(IPC.forgePath, job),
    file: (job) => ipcRenderer.invoke(IPC.forgeFile, job),
    removeJob: (job) => ipcRenderer.invoke(IPC.forgeRemoveJob, job),
    start: (request) => ipcRenderer.invoke(IPC.forgeStart, request),
    act: (id, action) => ipcRenderer.invoke(IPC.forgeAct, { id, action }),
    setPace: (id, pace) => ipcRenderer.invoke(IPC.forgeSetPace, { id, pace }),
    findCamera: (id) => ipcRenderer.invoke(IPC.forgeFindCamera, id),
    allowCamera: (id, address) => ipcRenderer.invoke(IPC.forgeAllowCamera, { id, address }),
    picture: (id) => ipcRenderer.invoke(IPC.forgePicture, id)
  },
  skills: {
    state: () => ipcRenderer.invoke(IPC.skillsState),
    invent: (request) => ipcRenderer.invoke(IPC.skillsInvent, request),
    edit: (request) => ipcRenderer.invoke(IPC.skillsEdit, request),
    update: (id) => ipcRenderer.invoke(IPC.skillsUpdate, id),
    updates: (id) => ipcRenderer.invoke(IPC.skillsUpdates, id),
    stop: () => ipcRenderer.invoke(IPC.skillsStop),
    discard: (id) => ipcRenderer.invoke(IPC.skillsDiscard, id),
    install: (invention) => ipcRenderer.invoke(IPC.skillsInstall, invention),
    change: (change) => ipcRenderer.invoke(IPC.skillsChange, change),
    run: (request) => ipcRenderer.invoke(IPC.skillsRun, request),
    pick: () => ipcRenderer.invoke(IPC.skillsPick),
    save: (ref) => ipcRenderer.invoke(IPC.skillsSave, ref),
    onEvent: (listener) => subscribe<SkillsEvent>(IPC.skillsEvent, listener)
  },
  computer: {
    state: () => ipcRenderer.invoke(IPC.computerState),
    apps: () => ipcRenderer.invoke(IPC.computerApps),
    change: (change) => ipcRenderer.invoke(IPC.computerChange, change),
    addFolder: (change) => ipcRenderer.invoke(IPC.computerAddFolder, change),
    decide: (id, yes) => ipcRenderer.invoke(IPC.computerDecide, { id, yes }),
    act: (ref, action) => ipcRenderer.invoke(IPC.computerAct, { ref, action }),
    pickDocuments: () => ipcRenderer.invoke(IPC.computerPick),
    activity: () => ipcRenderer.invoke(IPC.computerActivity),
    clearActivity: () => ipcRenderer.invoke(IPC.computerClear),
    undo: (id) => ipcRenderer.invoke(IPC.computerUndo, id),
    screens: () => ipcRenderer.invoke(IPC.screenSources),
    look: (id) => ipcRenderer.invoke(IPC.screenLook, id),
    share: (id) => ipcRenderer.invoke(IPC.screenShare, id),
    glance: () => ipcRenderer.invoke(IPC.screenGlance),
    onEvent: (listener) => subscribe<ComputerEvent>(IPC.computerEvent, listener)
  },
  cloudCopy: {
    state: () => ipcRenderer.invoke(IPC.copyState),
    signOut: () => ipcRenderer.invoke(IPC.copySignOut),
    sync: () => ipcRenderer.invoke(IPC.copySync),
    erase: () => ipcRenderer.invoke(IPC.copyErase)
  },
  update: {
    state: () => ipcRenderer.invoke(IPC.updateState),
    look: () => ipcRenderer.invoke(IPC.updateLook),
    install: () => ipcRenderer.invoke(IPC.updateInstall),
    seen: () => ipcRenderer.invoke(IPC.updateSeen),
    onEvent: (listener) => subscribe<UpdateView>(IPC.updateEvent, listener)
  },
  ultron: {
    fault: (report) => ipcRenderer.send(IPC.ultronFault, report),
    ready: () => ipcRenderer.invoke(IPC.ultronReady),
    note: () => ipcRenderer.invoke(IPC.ultronNote),
    seen: () => ipcRenderer.invoke(IPC.ultronSeen),
    state: () => ipcRenderer.invoke(IPC.ultronState),
    onEvent: (listener) => subscribe<UltronEvent>(IPC.ultronEvent, listener),
    investigate: (request) => ipcRenderer.invoke(IPC.ultronInvestigate, request),
    stop: () => ipcRenderer.invoke(IPC.ultronStop),
    test: (id) => ipcRenderer.invoke(IPC.ultronTest, id),
    install: (id) => ipcRenderer.invoke(IPC.ultronInstall, id),
    undo: (id) => ipcRenderer.invoke(IPC.ultronUndo, id),
    restore: () => ipcRenderer.invoke(IPC.ultronRestore),
    restart: () => ipcRenderer.invoke(IPC.ultronRestart),
    decline: (id) => ipcRenderer.invoke(IPC.ultronDecline, id),
    mark: (id, state) => ipcRenderer.invoke(IPC.ultronMark, { id, state }),
    forget: () => ipcRenderer.invoke(IPC.ultronForget),
    report: (id) => ipcRenderer.invoke(IPC.ultronReport, id),
    save: (id) => ipcRenderer.invoke(IPC.ultronSave, id)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    update: (patch) => ipcRenderer.invoke(IPC.settingsUpdate, patch),
    summonTaken: () => ipcRenderer.invoke(IPC.summonTaken)
  },
  account: {
    state: () => ipcRenderer.invoke(IPC.accountState),
    logins: () => ipcRenderer.invoke(IPC.accountLogins),
    signIn: (credentials) => ipcRenderer.invoke(IPC.accountSignIn, credentials),
    signInWith: (login) => ipcRenderer.invoke(IPC.accountSignInWith, login),
    forgot: (email) => ipcRenderer.invoke(IPC.accountForgot, email),
    setPassword: (change) => ipcRenderer.invoke(IPC.accountPassword, change),
    confirm: () => ipcRenderer.invoke(IPC.accountConfirm),
    sessions: () => ipcRenderer.invoke(IPC.accountSessions),
    endSession: (id) => ipcRenderer.invoke(IPC.accountEndSession, id),
    signOutEverywhere: () => ipcRenderer.invoke(IPC.accountSignOutAll),
    cancel: () => ipcRenderer.invoke(IPC.accountCancel),
    signOut: () => ipcRenderer.invoke(IPC.accountSignOut),
    choose: (choice) => ipcRenderer.invoke(IPC.accountChoose, choice),
    buy: (order) => ipcRenderer.invoke(IPC.accountBuy, order),
    manage: () => ipcRenderer.invoke(IPC.accountManage),
    team: (action) => ipcRenderer.invoke(IPC.accountTeam, action)
  },
  auth: {
    state: () => ipcRenderer.invoke(IPC.authState),
    register: (entrance) => ipcRenderer.invoke(IPC.authRegister, entrance),
    signIn: (entrance) => ipcRenderer.invoke(IPC.authSignIn, entrance),
    recover: (recovery) => ipcRenderer.invoke(IPC.authRecover, recovery),
    forgot: (who) => ipcRenderer.invoke(IPC.authForgot, who),
    newPassword: (password) => ipcRenderer.invoke(IPC.authNewPassword, password),
    bring: (old) => ipcRenderer.invoke(IPC.authBring, old),
    cancel: () => ipcRenderer.invoke(IPC.authCancel),
    signOut: () => ipcRenderer.invoke(IPC.authSignOut),
    onEnding: (listener) => subscribe(IPC.authEnding, listener),
    flushed: () => ipcRenderer.invoke(IPC.authFlushed),
    changePassword: (change) => ipcRenderer.invoke(IPC.authPassword, change),
    renewCode: (password) => ipcRenderer.invoke(IPC.authCode, password),
    prove: (code) => ipcRenderer.invoke(IPC.authProve, code),
    activity: () => ipcRenderer.invoke(IPC.authActivity),
    deleteAccount: (password) => ipcRenderer.invoke(IPC.authDelete, password)
  },
  security: {
    overview: () => ipcRenderer.invoke(IPC.securityOverview),
    setRole: (change) => ipcRenderer.invoke(IPC.securityRole, change),
    removeAccount: (removal) => ipcRenderer.invoke(IPC.securityRemove, removal),
    allowAgain: (id) => ipcRenderer.invoke(IPC.securityAllow, id),
    setPolicy: (change) => ipcRenderer.invoke(IPC.securityPolicy, change),
    see: () => ipcRenderer.invoke(IPC.securitySee)
  },
  admin: {
    standing: () => ipcRenderer.invoke(IPC.adminStanding),
    refresh: () => ipcRenderer.invoke(IPC.adminRefresh),
    claim: (claim) => ipcRenderer.invoke(IPC.adminClaim, claim),
    overview: () => ipcRenderer.invoke(IPC.adminOverview),
    users: (question) => ipcRenderer.invoke(IPC.adminUsers, question),
    log: (before) => ipcRenderer.invoke(IPC.adminLog, before),
    security: (before) => ipcRenderer.invoke(IPC.adminSecurity, before),
    status: () => ipcRenderer.invoke(IPC.adminStatus),
    act: (request) => ipcRenderer.invoke(IPC.adminAct, request)
  },
  plan: { access: () => ipcRenderer.invoke(IPC.planAccess) },
  telemetry: { read: () => ipcRenderer.invoke(IPC.telemetryRead) },
  window: { action: (action) => ipcRenderer.invoke(IPC.windowAction, action) }
}

contextBridge.exposeInMainWorld('jay', api)
