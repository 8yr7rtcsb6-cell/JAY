import { create } from 'zustand'
import {
  CAD_LIMITS, parseDesign, type CadBody, type CadDesign, type CadPart, type Clash, type Cut, type DrawnView, type Feature, type Measurement
} from '@shared/cad'
import type { WorkReply } from '@shared/engineering'
import { Refusal } from '@shared/fields'
import { OBJECT_COLORS } from '@/features/stage/objects'
import { newFeature, type Addable } from '@/lib/cad/features'
import { beforeFeature, bringTogether, buildKey, explodeParts, middleCut, scaleShifts, toPart, wholeBox, type Picked } from '@/lib/cad/place'
import { stlOfBodies, threeMfOf } from '@/lib/cad/printing'
import { glbOf } from '@/lib/cad/shape'
import { download } from '@/lib/download'
import { persist } from '@/lib/persist'
import { useAssets } from './assets'

/** What a design can be saved as. STEP stays exact, the others are triangles for 3D printing. */
export const CAD_FILES = { step: 'STEP, exact', '3mf': '3MF, for printing', stl: 'STL, for printing' } as const
export type CadFile = keyof typeof CAD_FILES
export type CadMode = 'model' | 'section' | 'drawing'
interface Problem {
  message: string
  part?: string
  step?: number
}

interface CadState {
  designs: CadDesign[]
  currentId: string | null
  partId: string | null
  featureId: string | null
  /** The fillet or chamfer whose edges are being picked. The part is shown as it was before it. */
  pickingFor: string | null
  past: CadDesign[]
  future: CadDesign[]
  mode: CadMode
  cut: Cut
  /** 0 is assembled, 1 fully apart. */
  spread: number
  /** From the last build that worked. */
  bodies: CadBody[]
  building: boolean
  /** Why the latest build failed. The bodies are then older than the design. */
  problem: Problem | null
  picks: Picked[]
  measured: Measurement | null
  views: DrawnView[] | null
  drawingCut: boolean
  clashes: Clash[] | null
  /** What else is running: an import, an export, a check. */
  busy: string | null
  notice: { text: string; good: boolean } | null

  hydrate: (designs: CadDesign[]) => void
  create: () => void
  open: (id: string | null) => void
  /** Into the bin. */
  removeDesign: (id: string) => void
  rename: (id: string, name: string) => void
  duplicate: (id: string) => void
  /** Shows other content under the same design, such as an older version. Its name stays. */
  replace: (design: CadDesign) => void
  /** Changes the open design. Returns what isn't allowed about it, or null once it is done. */
  edit: (change: (design: CadDesign) => CadDesign, what?: string) => string | null
  editPart: (id: string, change: Partial<Omit<CadPart, 'id'>>, what?: string) => string | null
  addPart: () => void
  removePart: (id: string) => void
  duplicatePart: (id: string) => void
  selectPart: (id: string | null) => void
  selectFeature: (id: string | null) => void
  addFeature: (kind: Addable) => void
  setFeature: (feature: Feature) => string | null
  removeFeature: (id: string) => void
  moveFeature: (id: string, by: -1 | 1) => void
  undo: () => void
  redo: () => void

  setMode: (mode: CadMode) => void
  setCut: (cut: Cut) => void
  setSpread: (spread: number) => void
  setDrawingCut: (on: boolean) => void
  pick: (picked: Picked | null, more: boolean) => void
  bringTogether: () => void
  /** Uses the picked edges for the open fillet or chamfer. */
  usePickedEdges: () => void
  /** Shows the part as it was before the open fillet or chamfer, to pick its edges there. Again to stop. */
  pickEdges: () => void
  /** Sets a part down on top of another one. */
  standOn: (id: string, other: string) => void
  findClashes: () => Promise<void>
  refresh: () => void
  importStep: (name: string, bytes: Uint8Array) => Promise<string | null>
  exportAs: (kind: CadFile) => Promise<void>
  toWorkspace: () => Promise<boolean>
  dismiss: () => void
}

const HISTORY_LIMIT = 100
const SAME_EDIT_MS = 800
/** Waits for the next key, so typing doesn't start a build per digit. */
const BUILD_DELAY_MS = 120

const colorFor = (index: number): string => OBJECT_COLORS[index % OBJECT_COLORS.length] ?? OBJECT_COLORS[0] ?? ''
const blankPart = (index: number, features: Feature[] = []): CadPart => ({
  id: crypto.randomUUID(),
  name: `Part ${index + 1}`,
  color: colorFor(index),
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  shown: true,
  features
})

/** The open design. */
export const currentOf = ({ designs, currentId }: Pick<CadState, 'designs' | 'currentId'>): CadDesign | undefined =>
  designs.find(({ id }) => id === currentId)

export const useCad = create<CadState>()((set, get) => {
  let lastEdit = { what: '', at: 0 }
  let timer = 0
  /** What the bodies or the drawing on screen were made from. */
  let shownKey = ''
  let drawnKey = ''

  const save = (designs: CadDesign[]): void => {
    set({ designs })
    persist('designs', designs)
  }
  const say = <T>(reply: WorkReply<T>): T | null => {
    if (reply.ok) return reply.value
    if (!reply.cancelled) set({ notice: { text: reply.message, good: false } })
    return null
  }
  /** The bodies of the whole model, without a section through it. */
  const wholeOf = async (design: CadDesign): Promise<CadBody[] | null> =>
    shownKey === buildKey(design, null) ? get().bodies : say(await window.jay.cad.build(design, null))
  const cutNow = (): Cut | null => (get().mode === 'section' ? get().cut : null)
  const hasBody = (design: CadDesign): boolean => design.parts.some(({ shown, features }) => shown && features.length > 0)

  const designNow = (): CadDesign | undefined => {
    const design = currentOf(get())
    return design && beforeFeature(design, get().pickingFor)
  }
  /** The edges a fillet has already, so picking goes on from there. */
  const pickedBefore = (bodies: CadBody[]): Picked[] => {
    for (const part of currentOf(get())?.parts ?? []) {
      const feature = part.features.find(({ id }) => id === get().pickingFor)
      if (feature?.do !== 'fillet' && feature?.do !== 'chamfer') continue
      const edges = bodies.find(({ id }) => id === part.id)?.edges ?? []
      return edges.flatMap((facts, index) => {
        const middle = toPart(part, facts.middle)
        const known = feature.near?.some((spot) => Math.hypot(...spot.map((value, axis) => value - (middle[axis] ?? 0))) < 0.01)
        return known ? [{ part: part.id, kind: 'edge' as const, index, facts }] : []
      })
    }
    return []
  }

  async function build(): Promise<void> {
    const design = designNow()
    if (!design) return
    const cut = cutNow()
    const key = buildKey(design, cut)
    if (key === shownKey) return set({ building: false, problem: null })
    if (!hasBody(design)) {
      shownKey = key
      return set({ bodies: [], building: false, problem: null, picks: [], measured: null })
    }
    set({ building: true })
    const reply = await window.jay.cad.build(design, cut)
    const now = designNow()
    // A newer change has started a build of its own.
    if (!now || now.id !== design.id || buildKey(now, cutNow()) !== key) return
    if (!reply.ok) {
      if (!reply.cancelled) set({ problem: { message: reply.message, ...(reply.part ? { part: reply.part } : {}), ...(reply.step !== undefined ? { step: reply.step } : {}) } })
      return set({ building: false })
    }
    shownKey = key
    set({ bodies: reply.value, building: false, problem: null, picks: pickedBefore(reply.value), measured: null, clashes: null })
  }

  async function draw(): Promise<void> {
    const { drawingCut, cut, spread, bodies } = get()
    const design = currentOf(get())
    if (!design || !hasBody(design)) return set({ views: null, building: false })
    const shifts = spread > 0 ? scaleShifts(explodeParts(bodies), spread) : {}
    const section = drawingCut ? cut : null
    const key = JSON.stringify([buildKey(design, section), shifts])
    if (key === drawnKey && get().views) return set({ building: false })
    set({ building: true })
    const reply = await window.jay.cad.draw(design, section, shifts)
    if (get().mode !== 'drawing') return
    set({ building: false })
    if (reply.ok) {
      drawnKey = key
      set({ views: reply.value, problem: null })
    } else if (!reply.cancelled) {
      set({ problem: { message: reply.message, ...(reply.part ? { part: reply.part } : {}), ...(reply.step !== undefined ? { step: reply.step } : {}) } })
    }
  }

  const refresh = (): void => {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      const work = get().mode === 'drawing' ? build().then(draw) : build()
      work.catch((error: unknown) => {
        console.error('A CAD job failed', error)
        set({ building: false, problem: { message: 'JAY couldn’t work on this design. Try again, or restart JAY.' } })
      })
    }, BUILD_DELAY_MS)
  }

  const show = (design: CadDesign | undefined): void => {
    shownKey = ''
    drawnKey = ''
    lastEdit = { what: '', at: 0 }
    set({
      currentId: design?.id ?? null,
      partId: design?.parts[0]?.id ?? null,
      featureId: null,
      pickingFor: null,
      past: [],
      future: [],
      mode: 'model',
      cut: { axis: 'y', at: 0, flip: true },
      spread: 0,
      bodies: [],
      problem: null,
      picks: [],
      measured: null,
      views: null,
      drawingCut: false,
      clashes: null,
      notice: null
    })
    if (design) refresh()
  }

  const put = (next: CadDesign): void => {
    save(get().designs.map((design) => (design.id === next.id ? next : design)))
    const { partId, featureId } = get()
    const part = next.parts.find(({ id }) => id === partId)
    set({
      pickingFor: null,
      partId: part?.id ?? next.parts[0]?.id ?? null,
      featureId: part?.features.some(({ id }) => id === featureId) ? featureId : null
    })
    refresh()
  }

  const edit: CadState['edit'] = (change, what = '') => {
    const { past } = get()
    const design = currentOf(get())
    if (!design) return null
    let next: CadDesign
    try {
      // The same check the main process makes, so a wrong value is refused while its field is in view.
      next = parseDesign({ ...change(design), updatedAt: Date.now() })
    } catch (error) {
      if (error instanceof Refusal) return error.message
      throw error
    }
    const at = Date.now()
    const continues = what !== '' && what === lastEdit.what && at - lastEdit.at < SAME_EDIT_MS
    lastEdit = { what, at }
    set({ past: continues ? past : [...past, design].slice(-HISTORY_LIMIT), future: [], notice: null })
    put(next)
    return null
  }
  const editPart: CadState['editPart'] = (id, change, what) =>
    edit((design) => ({ ...design, parts: design.parts.map((part) => (part.id === id ? { ...part, ...change } : part)) }), what)
  const editFeatures = (change: (features: Feature[]) => Feature[]): string | null => {
    const { partId } = get()
    return edit((design) => ({
      ...design,
      parts: design.parts.map((part) => (part.id === partId ? { ...part, features: change(part.features) } : part))
    }))
  }

  /** Runs something the user waits for. One at a time. */
  async function during<T>(busy: string, work: () => Promise<T>): Promise<T | null> {
    if (get().busy) return null
    set({ busy, notice: null })
    try {
      return await work()
    } catch (error) {
      console.error(`Failed: ${busy}`, error)
      set({ notice: { text: 'This didn’t work. Try again, or restart JAY.', good: false } })
      return null
    } finally {
      set({ busy: null })
    }
  }

  return {
    designs: [],
    currentId: null,
    partId: null,
    featureId: null,
    pickingFor: null,
    past: [],
    future: [],
    mode: 'model',
    cut: { axis: 'y', at: 0, flip: true },
    spread: 0,
    bodies: [],
    building: false,
    problem: null,
    picks: [],
    measured: null,
    views: null,
    drawingCut: false,
    clashes: null,
    busy: null,
    notice: null,

    hydrate: (designs) => set({ designs }),
    create: () => {
      const { designs } = get()
      const names = new Set(designs.map(({ name }) => name))
      let number = 1
      while (names.has(`Design ${number}`)) number++
      const plate: Feature = {
        id: crypto.randomUUID(), do: 'extrude', mode: 'add', plane: 'top', distance: 10, profile: { kind: 'rectangle', width: 60, height: 40 }
      }
      const design: CadDesign = { id: crypto.randomUUID(), name: `Design ${number}`, updatedAt: Date.now(), parts: [blankPart(0, [plate])] }
      save([design, ...designs])
      show(design)
    },
    open: (id) => show(get().designs.find((design) => design.id === id)),
    removeDesign: (id) => {
      if (get().currentId === id) show(undefined)
      save(get().designs.filter((design) => design.id !== id))
    },
    rename: (id, name) => {
      if (name.trim()) save(get().designs.map((design) => (design.id === id ? { ...design, name: name.trim() } : design)))
    },
    duplicate: (id) => {
      const design = get().designs.find((entry) => entry.id === id)
      if (design) save([{ ...design, id: crypto.randomUUID(), name: `${design.name} copy`, updatedAt: Date.now() }, ...get().designs])
    },
    replace: (design) => {
      const now = get().designs.find((entry) => entry.id === design.id)
      if (!now) return
      const next = { ...design, name: now.name }
      save(get().designs.map((entry) => (entry === now ? next : entry)))
      if (get().currentId === next.id) show(next)
    },

    edit,
    editPart,
    addPart: () => {
      const design = currentOf(get())
      if (!design || design.parts.length >= CAD_LIMITS.parts) return
      const box = wholeBox(get().bodies)
      const part = { ...blankPart(design.parts.length), position: [box.isEmpty() ? 0 : Math.ceil(box.max.x + 30), 0, 0] as [number, number, number] }
      edit((now) => ({ ...now, parts: [...now.parts, part] }))
      set({ partId: part.id, featureId: null })
    },
    removePart: (id) => void edit((design) => ({ ...design, parts: design.parts.filter((part) => part.id !== id) })),
    duplicatePart: (id) => {
      const design = currentOf(get())
      const part = design?.parts.find((entry) => entry.id === id)
      const body = get().bodies.find((entry) => entry.id === id)
      if (!design || !part) return
      const width = body ? body.max[0] - body.min[0] : 20
      const [x, y, z] = part.position
      const copy: CadPart = {
        ...part,
        id: crypto.randomUUID(),
        name: `${part.name.slice(0, 74)} copy`,
        position: [Math.round((x + width + 10) * 100) / 100, y, z],
        features: part.features.map((feature) => ({ ...feature, id: crypto.randomUUID() }))
      }
      edit((now) => ({ ...now, parts: [...now.parts, copy] }))
      set({ partId: copy.id, featureId: null })
    },
    selectPart: (partId) => {
      set({ partId, featureId: null, pickingFor: null })
      refresh()
    },
    selectFeature: (featureId) => {
      set({ featureId, pickingFor: null })
      refresh()
    },
    addFeature: (kind) => {
      const { partId, bodies } = get()
      const design = currentOf(get())
      const part = design?.parts.find(({ id }) => id === partId)
      if (!design || !part) return
      const feature = newFeature(kind, part, bodies.find(({ id }) => id === part.id), design.parts.filter(({ id }) => id !== part.id))
      if (!feature) return
      editFeatures((features) => [...features, feature])
      set({ featureId: feature.id })
      if ((feature.do === 'fillet' || feature.do === 'chamfer') && get().picks.some(({ kind: what, part: on }) => what === 'edge' && on === part.id)) {
        get().usePickedEdges()
      }
    },
    setFeature: (feature) => editFeatures((features) => features.map((entry) => (entry.id === feature.id ? feature : entry))),
    removeFeature: (id) => void editFeatures((features) => features.filter((feature) => feature.id !== id)),
    moveFeature: (id, by) =>
      void editFeatures((features) => {
        const from = features.findIndex((feature) => feature.id === id)
        const [moving, other] = [features[from], features[from + by]]
        if (!moving || !other) return features
        return features.with(from, other).with(from + by, moving)
      }),
    undo: () => {
      const { past, future } = get()
      const design = currentOf(get())
      const before = past.at(-1)
      if (!design || !before) return
      lastEdit = { what: '', at: 0 }
      set({ past: past.slice(0, -1), future: [design, ...future] })
      put(before)
    },
    redo: () => {
      const { past, future } = get()
      const design = currentOf(get())
      const [next, ...rest] = future
      if (!design || !next) return
      lastEdit = { what: '', at: 0 }
      set({ past: [...past, design], future: rest })
      put(next)
    },

    setMode: (mode) => {
      const { mode: before, cut, bodies } = get()
      if (mode === before) return
      const fresh = mode === 'section' && cut.at === 0 && bodies.length > 0
      set({ mode, pickingFor: null, picks: [], measured: null, problem: null, ...(fresh ? { cut: middleCut(bodies, cut.axis, cut.flip) } : {}) })
      refresh()
    },
    setCut: (cut) => {
      set({ cut })
      refresh()
    },
    setSpread: (spread) => {
      set({ spread, measured: null, picks: [] })
      if (get().mode === 'drawing') refresh()
    },
    setDrawingCut: (drawingCut) => {
      const { cut, bodies } = get()
      set({ drawingCut, ...(drawingCut && cut.at === 0 ? { cut: middleCut(bodies, cut.axis, cut.flip) } : {}) })
      refresh()
    },

    pick: (picked, more) => {
      const { picks, featureId, pickingFor } = get()
      // Only edges of that one part count now, and each click adds or removes one.
      if (pickingFor && (picked?.kind !== 'edge' || picked.part !== get().partId)) return picked ? undefined : set({ picks: [] })
      const design = currentOf(get())
      const editing = design?.parts.flatMap(({ features }) => features).find(({ id }) => id === featureId)
      // While a fillet is open, any number of edges can be picked for it.
      const most = editing?.do === 'fillet' || editing?.do === 'chamfer' ? CAD_LIMITS.points : 2
      if (!picked) return set({ picks: [], measured: null })
      const same = (entry: Picked): boolean => entry.part === picked.part && entry.kind === picked.kind && entry.index === picked.index
      const several = more || pickingFor !== null
      const rest = several ? picks.filter((entry) => !same(entry)) : []
      const next = several && rest.length < picks.length ? rest : [...rest, picked].slice(-most)
      set({ picks: next, measured: null, partId: picked.part, featureId: picked.part === get().partId ? featureId : null })
      const [a, b] = next
      if (!design || !a || !b || next.length !== 2 || pickingFor) return
      const target = ({ part, kind, index }: Picked): { part: string; kind: 'face' | 'edge'; index: number } => ({ part, kind, index })
      window.jay.cad.measure(design, cutNow(), [target(a), target(b)]).then(
        (reply) => {
          if (get().picks !== next) return
          const measured = say(reply)
          if (measured) set({ measured })
        },
        (error: unknown) => console.error('Could not measure', error)
      )
    },
    bringTogether: () => {
      const { picks } = get()
      const [first, second] = picks
      if (!first || !second) return
      const shift = bringTogether(first, second)
      if (typeof shift === 'string') return set({ notice: { text: shift, good: false } })
      const part = currentOf(get())?.parts.find(({ id }) => id === second.part)
      if (part) editPart(part.id, { position: part.position.map((value, axis) => Math.round((value + (shift[axis] ?? 0)) * 1e6) / 1e6) as CadPart['position'] })
    },
    pickEdges: () => {
      const { featureId, pickingFor } = get()
      set({ pickingFor: pickingFor ? null : featureId, picks: [], measured: null })
      refresh()
    },
    usePickedEdges: () => {
      const { picks, partId, featureId } = get()
      const part = currentOf(get())?.parts.find(({ id }) => id === partId)
      const feature = part?.features.find(({ id }) => id === featureId)
      if (!part || (feature?.do !== 'fillet' && feature?.do !== 'chamfer')) return
      const near = picks.filter((entry) => entry.kind === 'edge' && entry.part === part.id).map(({ facts }) => toPart(part, facts.middle))
      if (near.length > 0) get().setFeature({ ...feature, edges: 'picked', near })
    },
    standOn: (id, other) => {
      const { bodies } = get()
      const part = currentOf(get())?.parts.find((entry) => entry.id === id)
      const body = bodies.find((entry) => entry.id === id)
      const base = bodies.find((entry) => entry.id === other)
      if (!part || !body || !base) return
      const middle = (box: CadBody, axis: 0 | 1): number => (box.min[axis] + box.max[axis]) / 2
      const [x, y, z] = part.position
      const tidy = (value: number): number => Math.round(value * 1e6) / 1e6
      editPart(id, {
        position: [tidy(x + middle(base, 0) - middle(body, 0)), tidy(y + middle(base, 1) - middle(body, 1)), tidy(z + base.max[2] - body.min[2])]
      })
    },
    findClashes: async () => {
      const design = currentOf(get())
      if (!design) return
      await during('Looking for overlaps', async () => {
        const clashes = say(await window.jay.cad.clashes(design))
        if (clashes) set({ clashes })
      })
    },
    refresh: () => {
      shownKey = ''
      drawnKey = ''
      refresh()
    },

    importStep: async (name, bytes) => {
      let message: string | null = 'Another job is still running. Try again in a moment.'
      await during(`Reading ${name}`, async () => {
        const reply = await window.jay.cad.importStep(bytes)
        message = reply.ok ? null : reply.message
        if (!reply.ok) return
        const { source, parts, skipped } = reply.value
        const design: CadDesign = {
          id: crypto.randomUUID(),
          name: name.replace(/\.(?:step|stp)$/i, '').trim().slice(0, 80) || 'Imported design',
          updatedAt: Date.now(),
          parts: parts.map((part, index) => ({
            ...blankPart(index, [{ id: crypto.randomUUID(), do: 'body', mode: 'add', source, index: part.index }]),
            name: part.name,
            position: part.position,
            rotation: part.rotation
          }))
        }
        save([design, ...get().designs])
        show(design)
        if (skipped > 0) {
          set({ notice: { text: `${skipped === 1 ? 'One entry' : `${skipped} entries`} ${skipped === 1 ? 'has' : 'have'} no body JAY can follow, only surfaces, lines or damaged shapes. ${skipped === 1 ? 'It was' : 'They were'} left out.`, good: false } })
        }
      })
      return message
    },
    exportAs: async (kind) => {
      const design = currentOf(get())
      if (!design) return
      await during(`Writing the ${kind.toUpperCase()} file`, async () => {
        if (kind === 'step') {
          const bytes = say(await window.jay.cad.exportStep(design))
          if (bytes) download(new Blob([bytes], { type: 'model/step' }), `${design.name}.step`)
          return
        }
        const whole = await wholeOf(design)
        if (!whole) return
        const bytes = kind === 'stl' ? stlOfBodies(whole) : await threeMfOf(design.name, design.parts, whole)
        download(new Blob([bytes], { type: `model/${kind}` }), `${design.name}.${kind}`)
      })
      refresh()
    },
    toWorkspace: async () => {
      const design = currentOf(get())
      if (!design) return false
      const done = await during('Making a model for the workspace', async () => {
        const whole = await wholeOf(design)
        if (!whole) return false
        return useAssets.getState().placeDesign(design, await glbOf(design.parts, whole))
      })
      // Building the whole model may have stopped a build of the section.
      refresh()
      return done ?? false
    },
    dismiss: () => set({ notice: null, problem: null })
  }
})
