import { create } from 'zustand'
import { parseCommand } from '@shared/commands'
import { asksForScreen, mayBeComputer, readComputerRequest } from '@shared/computerWords'
import type { DocumentInfo, Task } from '@shared/computer'
import { MAX_CONTEXT_LENGTH, MAX_QUESTION_LENGTH, MIN_MEMBERS, type CouncilSession } from '@shared/council'
import { mayBeGap, mayFit } from '@shared/skillWords'
import { hearDecision, hearMemory } from '@shared/remember'
import type { AssistantErrorCode, AssistantEvent, Conversation, Message } from '@shared/types'
import { readCameraRequest } from '@/lib/cameraWords'
import { toContext, toTurns } from '@/lib/history'
import { currentSeating } from '@/lib/modes'
import { readMediaWish } from '@/lib/mediaWords'
import { persist } from '@/lib/persist'
import { explainRefusal, runInWorkspace, runStageCommand } from '@/lib/runStageCommand'
import { runMediaWish } from '@/lib/runMediaWish'
import { runPhysicsCommand } from '@/lib/runPhysicsCommand'
import { viewerFor } from '@/lib/viewer'
import { contextFor, type BuildContext } from '@/lib/workspaceView'
import { useCouncil } from './council'
import { useMemory } from './memory'
import { hasTask, useComputer } from './computer'
import { useSkills } from './skills'
import { picturesOf, usePictures, type Given } from './pictures'
import { useProjects } from './projects'
import { useSpeaker } from './speaker'
import { useSystem } from './system'
import { useUi } from './ui'
import { useVision } from './vision'

const TITLE_LENGTH = 60
/** While a reply comes in, it is saved this often. */
const SAVE_EVERY_MS = 2000

interface ChatState {
  conversations: Conversation[]
  conversationId: string
  messages: Message[]
  draft: string
  /** Id of the reply being generated. It doubles as the IPC request id. */
  activeId: string | null
  hydrate: (conversations: Conversation[]) => void
  setDraft: (draft: string) => void
  /** The way in for everything people type or say. Plain 3D instructions are carried out right here. */
  ask: (text: string, options?: { spoken: boolean }) => Promise<void>
  /** `spoken` asks for a reply that sounds right when it is read aloud. */
  send: (text: string, options?: { spoken?: boolean; given?: Given; plain?: boolean }) => void
  /** Answers a question about the computer with a click. */
  answerTask: (id: string, yes: boolean) => Promise<void>
  /** The user allowed one model to read a document, so the question that needs it is asked again with it. */
  readFor: (id: string, document: DocumentInfo, viewer: string) => void
  /** Shows something JAY did by itself, without asking a model. */
  report: (request: string, reply: string, label?: string) => void
  /** Asks the last question again, for example with another model. One with pictures goes back to the message box. */
  /** Asks the question before this reply once more. `plain` leaves the skills out of it. */
  again: (id: string, plain: boolean) => void
  /** Puts what a skill made into the reply it belongs to. */
  say: (id: string, content: string) => void
  retry: () => void
  stop: () => void
  startNew: () => void
  open: (id: string) => void
  remove: (id: string) => void
  receive: (event: AssistantEvent) => void
  /** Keeps or declines what JAY offered to remember. */
  decide: (messageId: string, keep: boolean) => void
  rename: (id: string, title: string) => void
  /** Files a finished conversation without opening it. Returns its id. */
  add: (title: string, messages: Message[]) => string
  /** Copies the council's final answer into the message that waits for it. */
  followCouncil: (session: CouncilSession, running: boolean) => void
}

const patchMessage = (messages: Message[], id: string, patch: Partial<Message>): Message[] =>
  messages.map((message) => (message.id === id ? { ...message, ...patch } : message))

export const useChat = create<ChatState>()((set, get) => {
  const commit = (conversations: Conversation[]): void => {
    set({ conversations })
    persist('conversations', conversations)
  }

  let archivedAt = 0
  /** Files the open conversation, newest first. */
  const archive = (): void => {
    const { conversations, conversationId, messages } = get()
    const [first] = messages
    if (!first) return
    // One the user gave it stays.
    const title = conversations.find(({ id }) => id === conversationId)?.title ?? first.content.replace(/\s+/g, ' ').slice(0, TITLE_LENGTH)
    archivedAt = Date.now()
    const entry = { id: conversationId, title, updatedAt: archivedAt, messages }
    commit([entry, ...conversations.filter(({ id }) => id !== conversationId)])
  }

  const show = (conversationId: string, messages: Message[]): void => {
    const interrupted = get().activeId !== null
    get().stop()
    if (interrupted) archive()
    set({ conversationId, messages, activeId: null })
  }

  const fail = (requestId: string, code: AssistantErrorCode, message: string): void =>
    get().receive({ requestId, type: 'error', code, message })

  /** Council Mode: the specialists answer instead of one model. */
  const askCouncil = (requestId: string, question: string, before: Message[]): void => {
    set({ messages: patchMessage(get().messages, requestId, { source: 'council', label: 'JAY Council' }) })
    const { settings, provider } = useSystem.getState()
    if (!provider || provider.models.length + provider.cloud.length === 0) {
      return fail(requestId, provider?.online ? 'no-model' : 'offline', 'There is no AI model to ask.')
    }
    const seating = currentSeating(settings, provider)
    if (seating.members.length < MIN_MEMBERS || !seating.chair) {
      return fail(requestId, 'council', 'Council Mode needs at least two filled seats and a chair.')
    }
    if (question.length > MAX_QUESTION_LENGTH) {
      return fail(requestId, 'failed', 'That’s too long for the council. Shorten it, or use another mode.')
    }
    if (useCouncil.getState().running) {
      return fail(requestId, 'council', 'The council is still busy with another question.')
    }
    useCouncil.getState().askFor(requestId, question, toContext(toTurns(before), MAX_CONTEXT_LENGTH), seating)
  }

  /** The scene as it was when the open request was sent, if it is about the workspace. */
  let building: BuildContext | null = null
  /** What the council gets when a message turns out to be an ordinary question. */
  let aside: (() => void) | null = null

  const build = (commands: unknown, requestId: string): string => {
    if (!building || building.projectId !== useProjects.getState().currentId) {
      return 'You opened another project in the meantime, so I changed nothing.'
    }
    try {
      const report = runInWorkspace(commands, building.refs, requestId)
      set({ messages: patchMessage(get().messages, requestId, { built: true }) })
      return report
    } catch (error) {
      return explainRefusal(error)
    }
  }

  /** Offers to keep something the user just mentioned. Nothing is kept until they say yes. */
  const offer = (): void => {
    const { messages, conversations } = get()
    const [question, reply] = messages.slice(-2)
    if (!useSystem.getState().settings.suggestMemories || question?.role !== 'user' || !reply?.content || reply.source === 'skill') return
    const declined = conversations.flatMap((entry) => entry.messages).flatMap(({ suggestion }) => (suggestion?.state === 'declined' ? [suggestion.text] : []))
    const heard = hearMemory(question.content, useMemory.getState().memories, declined)
    if (heard && 'suggestion' in heard) set({ messages: patchMessage(messages, reply.id, { suggestion: heard.suggestion }) })
  }

  /** The words of a task become part of the conversation. The card with its buttons lasts until JAY closes. */
  const showTask = (task: Task): void => {
    useComputer.getState().keep(task)
    set({ messages: patchMessage(get().messages, task.id, { content: task.text }) })
  }

  const finish = (): void => {
    set({ activeId: null })
    offer()
    archive()
  }

  /** "Remember that…", and the yes or no after it. Works without any model. */
  const answerMemory = (text: string): boolean => {
    const last = get().messages.at(-1)
    if (last?.source === 'skill' && last.suggestion?.state === 'open') {
      const decision = hearDecision(text)
      if (decision !== null) {
        get().decide(last.id, decision)
        get().report(text, decision ? 'Done. You can change it under Memory at any time.' : 'All right, I won’t.')
        return true
      }
    }
    const heard = hearMemory(text, [])
    if (heard && 'refused' in heard) {
      get().report(text, heard.refused)
      return true
    }
    if (!heard?.asked) return false
    get().report(text, `Shall I remember this? “${heard.suggestion.text}”`)
    const reply = get().messages.at(-1)
    if (reply) set({ messages: patchMessage(get().messages, reply.id, { suggestion: heard.suggestion }) })
    archive()
    return true
  }

  return {
    conversations: [],
    conversationId: crypto.randomUUID(),
    messages: [],
    draft: '',
    activeId: null,

    hydrate: (conversations) => set({ conversations }),
    setDraft: (draft) => set({ draft }),

    ask: async (text, options) => {
      if (get().activeId || !text.trim()) return
      const { attached, documents } = usePictures.getState()
      const isPlain = attached.length + documents.length === 0
      if (isPlain && answerMemory(text)) return
      const { sharing } = useComputer.getState()
      if (isPlain && asksForScreen(text) && !sharing()) {
        get().report(text, 'Pick what I may look at above the message box. Then send your question.', 'Computer')
        useComputer.getState().openPicker(true)
        set({ draft: text })
        return
      }
      const camera = isPlain ? readCameraRequest(text) : null
      if (camera) {
        const said = useVision.getState().turn(camera.on)
        // The Dashboard shows the camera and the workspace together.
        if (camera.rest) useUi.getState().go('dashboard')
        else if (camera.on && useUi.getState().section !== 'dashboard') useUi.getState().go('vision')
        const more = camera.rest ? await runStageCommand(camera.rest) : ''
        get().report(text, [said, more].filter(Boolean).join(' '), 'Camera')
        // Whatever needs an AI gets one, on its own.
        if (more === null) await get().ask(camera.rest, options)
        return
      }
      const wish = isPlain ? readMediaWish(text) : null
      if (wish) return get().report(text, await runMediaWish(wish), 'Imagine')
      // First, because “run the simulation” also sounds like opening an app.
      const moved = isPlain ? runPhysicsCommand(text) : null
      if (moved !== null) return get().report(text, moved)
      const reply = isPlain && !readComputerRequest(text, new Date())
        ? await runStageCommand(text).catch((error: unknown) => {
            console.error('An instruction for the workspace failed', error)
            return null
          })
        : null
      if (reply !== null) return get().report(text, reply)
      // What JAY does by itself needs no picture. Any other message gets a fresh one while the screen is shared.
      if (isPlain && sharing() && !parseCommand(text.trim()) && !mayBeComputer(text) && !contextFor(text, false) && !(await useComputer.getState().glance())) {
        // The user expects JAY to see something, so nothing goes out without it unless they send it again.
        set({ draft: text })
        return
      }
      get().send(text, options)
    },

    send: (text, options) => {
      const content = text.trim()
      if (!content || get().activeId) return
      useSpeaker.getState().stop()

      const command = parseCommand(content)
      const order = command?.name === 'build' ? command.args : ''
      const isCommand = command !== null && !order
      const { attached, documents } = usePictures.getState()
      const waiting = !options?.given && !isCommand && attached.length + documents.length > 0
      const shown = options?.given ?? (waiting ? usePictures.getState().take() : null)
      const requestId = crypto.randomUUID()
      const before = get().messages
      const history = [
        ...before,
        {
          id: crypto.randomUUID(),
          role: 'user',
          content,
          ...(shown?.ids.length ? { pictures: shown.ids } : {}),
          ...(shown?.documents.length ? { documents: shown.documents } : {})
        } satisfies Message
      ]
      set({
        messages: [...history, { id: requestId, role: 'assistant', content: '' }],
        activeId: requestId
      })
      // Right away, so a crash doesn't take the question with it.
      archive()
      if (waiting && !shown) {
        return fail(requestId, 'failed', `No model may ${attached.length > 0 ? 'look at your picture' : 'read your document'} yet. Choose one above the message box, or remove it.`)
      }
      const { settings, provider } = useSystem.getState()
      const inCouncil = settings.mode === 'council' && !isCommand && !shown
      const isComputer = !isCommand && !shown && mayBeComputer(content)
      const maySkill = !options?.plain && !isCommand && !order && !shown && (mayBeGap(content) || mayFit(content, useSkills.getState().usable()))
      building = isCommand || shown ? null : contextFor(order || content, order !== '')
      if (inCouncil && building && provider?.models.length === 0) {
        // Building takes one model, and only a local one may step in for the council.
        if (order) return fail(requestId, 'failed', 'In Council Mode I build with a local model, and there is none. Switch to Smart Mode to use a connected one.')
        building = null
      }
      aside = inCouncil ? () => askCouncil(requestId, content, before) : null
      // What the user added goes to the one model they chose, never to the whole council.
      if (inCouncil && !building && !isComputer && !maySkill) return aside?.()
      const turns = toTurns(history, picturesOf)
      const last = turns.at(-1)
      if (order && last) last.content = order
      window.jay.assistant
        .send({ requestId, turns, conversation: get().conversationId, ...(building ? { workspace: building.view } : {}), ...(isComputer ? { computer: true as const } : {}), ...(maySkill ? { skills: true as const } : {}), ...(shown ? { viewer: shown.viewer } : {}), ...(options?.spoken ? { spoken: true } : {}) })
        .catch((error: unknown) =>
          fail(requestId, 'failed', error instanceof Error ? error.message : String(error))
        )
    },

    report: (request, reply, label = '3D workspace') => {
      if (get().activeId) return
      const requestId = crypto.randomUUID()
      set({
        messages: [
          ...get().messages,
          { id: crypto.randomUUID(), role: 'user', content: request },
          { id: requestId, role: 'assistant', content: '' }
        ],
        activeId: requestId
      })
      const { receive } = get()
      receive({ requestId, type: 'start', source: 'skill', label })
      receive({ requestId, type: 'token', text: reply })
      receive({ requestId, type: 'done' })
    },

    answerTask: async (id, yes) => {
      if (hasTask(id)?.state !== 'open') return
      const task = await window.jay.computer.decide(id, yes)
      const { conversations, conversationId, messages, activeId } = get()
      showTask(task)
      if (messages.some((message) => message.id === id)) {
        if (!activeId) archive()
        return
      }
      // The user opened another conversation in the meantime. The one with the question still gets its answer.
      commit(conversations.map((entry) => (entry.id === conversationId ? entry : { ...entry, messages: patchMessage(entry.messages, id, { content: task.text }) })))
    },
    readFor: (id, document, viewer) => {
      const { messages, activeId } = get()
      const index = messages.findIndex((message) => message.id === id)
      const question = messages[index - 1]
      if (activeId || question?.role !== 'user') return
      useComputer.getState().drop(id)
      set({ messages: messages.filter((message) => message.id !== id && message !== question) })
      get().send(question.content, { given: { ids: [], documents: [document], viewer } })
    },

    again: (id, plain) => {
      const { messages, activeId } = get()
      const index = messages.findIndex((message) => message.id === id)
      const question = messages[index - 1]
      if (activeId || question?.role !== 'user') return
      useSkills.getState().drop(id)
      set({ messages: messages.filter((message) => message.id !== id && message !== question) })
      get().send(question.content, { plain })
    },
    say: (id, content) => {
      set({ messages: patchMessage(get().messages, id, { content }) })
      if (!get().activeId) archive()
    },

    retry: () => {
      const { messages, activeId } = get()
      const index = messages.findLastIndex((message) => message.role === 'user')
      const question = messages[index]
      if (!question || activeId) return
      if (question.pictures || question.documents) {
        // Sending these again needs permission again.
        usePictures.getState().reuse(question.pictures ?? [])
        usePictures.getState().addDocuments(question.documents ?? [])
        set({ draft: question.content })
        return
      }
      set({ messages: messages.slice(0, index) })
      get().send(question.content)
    },

    stop: () => {
      const { activeId } = get()
      const council = useCouncil.getState()
      if (activeId && council.current?.id === activeId) council.stop()
      else if (activeId) void window.jay.assistant.cancel(activeId)
      useSpeaker.getState().stop()
    },

    startNew: () => show(crypto.randomUUID(), []),
    open: (id) => {
      if (id === get().conversationId) return
      const conversation = get().conversations.find((entry) => entry.id === id)
      if (conversation) show(id, conversation.messages)
    },
    remove: (id) => {
      if (id === get().conversationId) show(crypto.randomUUID(), [])
      commit(get().conversations.filter((entry) => entry.id !== id))
    },

    decide: (messageId, keep) => {
      const suggestion = get().messages.find(({ id }) => id === messageId)?.suggestion
      if (suggestion?.state !== 'open') return
      if (keep) useMemory.getState().add(suggestion.text, suggestion.topic)
      set({ messages: patchMessage(get().messages, messageId, { suggestion: { ...suggestion, state: keep ? 'kept' : 'declined' } }) })
      if (!get().activeId) archive()
    },
    add: (title, messages) => {
      const id = crypto.randomUUID()
      commit([{ id, title: title.slice(0, 200), updatedAt: Date.now(), messages }, ...get().conversations])
      return id
    },
    rename: (id, title) => {
      if (title.trim()) commit(get().conversations.map((entry) => (entry.id === id ? { ...entry, title: title.trim().slice(0, 200) } : entry)))
    },

    receive: (event) => {
      const { messages, activeId } = get()
      // Events can still arrive for a reply that was cleared away.
      if (event.requestId !== activeId) return
      const reply = messages.find((message) => message.id === activeId)
      if (!reply) return

      switch (event.type) {
        case 'start':
        {
          const { note: _, ...fresh } = reply
          const next = { ...fresh, source: event.source, label: event.label, ...(event.note ? { note: event.note } : {}) }
          set({ messages: messages.map((message) => (message === reply ? next : message)) })
          break
        }
        case 'build': {
          const content = build(event.commands, reply.id)
          set({ messages: patchMessage(get().messages, reply.id, { content }) })
          break
        }
        case 'task': {
          showTask(event.task)
          break
        }
        case 'made':
          useSkills.getState().keep(reply.id, { type: 'made', run: event.run })
          break
        case 'offer':
          useSkills.getState().keep(reply.id, { type: 'offer', offer: event.offer })
          break
        case 'gap':
          useSkills.getState().keep(reply.id, { type: 'gap', gap: event.gap })
          break
        case 'note':
          set({ messages: patchMessage(messages, reply.id, { note: event.text }) })
          break
        case 'aside':
          aside?.()
          break
        case 'token':
          set({
            messages: patchMessage(messages, reply.id, { content: reply.content + event.text })
          })
          if (Date.now() - archivedAt > SAVE_EVERY_MS) archive()
          break
        case 'recalled':
          set({ messages: patchMessage(messages, reply.id, { recalled: event.items }) })
          break
        case 'done': {
          finish()
          // Allowed beforehand, so a model on this computer goes straight on.
          const read = hasTask(event.requestId)?.read
          const { settings, provider } = useSystem.getState()
          const reader = read && !read.ask ? viewerFor('', settings, provider, provider?.models) : ''
          if (read && reader) get().readFor(event.requestId, { ref: read.ref, name: read.name }, reader)
          break
        }
        case 'error':
          set({
            activeId: null,
            messages: patchMessage(messages, reply.id, {
              error: { code: event.code, message: event.message }
            })
          })
          archive()
          void useSystem.getState().refreshConnections()
          break
      }
    },

    followCouncil: (session, running) => {
      const { messages, activeId } = get()
      if (session.id !== activeId) return
      const { final } = session.steps
      const reply = messages.find((message) => message.id === activeId)
      if (!reply) return
      const content = final?.content ?? ''
      if (content !== reply.content) set({ messages: patchMessage(messages, reply.id, { content }) })
      if (running) return
      const error = session.error ?? final?.error
      if (error) fail(session.id, 'council', error)
      else finish()
    }
  }
})

useCouncil.subscribe(({ current, running }) => {
  if (current) useChat.getState().followCouncil(current, running)
})
