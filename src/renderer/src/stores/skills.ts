import { create } from 'zustand'
import type { WorkReply } from '@shared/engineering'
import { versionOf, type EditRequest, type Gap, type Invention, type InventRequest, type RunRequest, type Skill, type SkillCard, type SkillChange, type SkillOffer, type SkillRun, type SkillsEvent, type SkillsState } from '@shared/skills'
import { useUi } from './ui'

/** What a skill has to do with a reply. It lasts until JAY closes, like the files in it. */
export type ChatCard = { type: 'made'; run: SkillRun } | { type: 'offer'; offer: SkillOffer } | { type: 'gap'; gap: Gap }
const KEEP = 60

interface SkillsStore extends SkillsState {
  /** What the model writes right now. */
  text: string
  cards: { id: string; card: ChatCard }[]
  tab: 'invent' | 'library'
  /** The skill that is open in the library. */
  open: string | null
  /** The invention on the table. Null shows the empty form. */
  shown: string | null
  /** What the form starts with. */
  wish: { request: string; skill: string | null }
  /** The reply that led here, to ask again once the skill is there. */
  cameFrom: string | null
  problem: string | null
  hydrate: (state: SkillsState) => void
  receive: (event: SkillsEvent) => void
  usable: () => SkillCard[]
  keep: (id: string, card: ChatCard) => void
  drop: (id: string) => void
  show: (view: Partial<Pick<SkillsStore, 'tab' | 'open' | 'shown' | 'wish'>>) => void
  /** Opens the workspace with a wish filled in. */
  start: (request: string, options?: { skill?: string; cameFrom?: string }) => void
  invent: (request: InventRequest) => Promise<void>
  edit: (request: EditRequest) => Promise<void>
  update: (id: string) => Promise<void>
  stop: () => void
  discard: (id: string) => Promise<void>
  install: (id: string) => Promise<void>
  change: (change: SkillChange) => Promise<void>
  run: (request: RunRequest) => Promise<WorkReply<SkillRun>>
}

export const useSkills = create<SkillsStore>()((set, get) => {
  /** Shows what went wrong, or goes on with the value. */
  const settle = async <T>(work: Promise<WorkReply<T>>, then: (value: T) => void = () => undefined): Promise<void> => {
    set({ problem: null })
    const reply = await work
    if (reply.ok) then(reply.value)
    else set({ problem: reply.message })
  }
  const follow = (shown: string): void => set({ shown, tab: 'invent' })

  return {
    skills: [],
    inventions: [],
    text: '',
    cards: [],
    tab: 'invent',
    open: null,
    shown: null,
    wish: { request: '', skill: null },
    cameFrom: null,
    problem: null,

    hydrate: ({ skills, inventions }) => set({ skills, inventions }),
    receive: (event) => {
      if (event.type === 'text') set({ text: event.text })
      else if (event.type === 'state') get().hydrate(event.state)
      else {
        const { inventions } = get()
        const isNew = !inventions.some(({ id }) => id === event.invention.id)
        set({ inventions: isNew ? [event.invention, ...inventions] : inventions.map((entry) => (entry.id === event.invention.id ? event.invention : entry)) })
      }
    },
    usable: () => get().skills.flatMap((skill) => { const version = versionOf(skill); return skill.on && version ? [version.card] : [] }),
    keep: (id, card) => set({ cards: [...get().cards.filter((entry) => entry.id !== id), { id, card }].slice(-KEEP) }),
    drop: (id) => set({ cards: get().cards.filter((entry) => entry.id !== id) }),
    show: (view) => set({ ...view, problem: null }),
    start: (request, { skill, cameFrom } = {}) => {
      set({ tab: 'invent', shown: null, wish: { request, skill: skill ?? null }, cameFrom: cameFrom ?? null, problem: null })
      useUi.getState().go('skills')
    },
    invent: (request) => settle(window.jay.skills.invent(request), follow),
    edit: (request) => settle(window.jay.skills.edit(request), follow),
    update: (id) => settle(window.jay.skills.update(id), follow),
    stop: () => void window.jay.skills.stop(),
    discard: (id) => settle(window.jay.skills.discard(id), () => set({ shown: null })),
    install: (id) => settle(window.jay.skills.install(id), (skill) => {
      if (skill) set({ tab: 'library', open: skill, shown: null, wish: { request: '', skill: null } })
    }),
    change: (change) => settle(window.jay.skills.change(change), () => {
      if (change.type === 'remove') set({ open: null })
    }),
    run: (request) => window.jay.skills.run(request)
  }
})

export const isAtWork = (inventions: Invention[]): Invention | undefined => inventions.find(({ state }) => state === 'working')
/** Websites that skills which are switched on may contact. */
export const sitesOf = (skills: Skill[]): string[] => [...new Set(skills.flatMap((skill) => (skill.on ? (versionOf(skill)?.card.sites ?? []) : [])))]
