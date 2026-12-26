import { create } from 'zustand'
import { DEFAULT_PHYSICS } from '@shared/physics'
import { DEFAULT_LIGHT, type Project, type SceneData } from '@shared/scene'
import { LIBRARY_LIMITS } from '@shared/library'
import { persist } from '@/lib/persist'
import { useStudio } from './studio'

interface ProjectsState {
  projects: Project[]
  /** The project open in the workspace. Edits are saved to it as they happen. */
  currentId: string
  hydrate: (projects: Project[]) => void
  create: () => void
  /** A new project with something in it, such as an example. */
  createWith: (name: string, about: string, scene: SceneData) => void
  open: (id: string) => void
  rename: (id: string, name: string) => void
  describe: (id: string, about: string) => void
  duplicate: (id: string) => void
  /** Shows other content under the same project, such as an older version. Its name stays. */
  replace: (project: Project) => void
  /** Into the bin. */
  remove: (id: string) => void
}

const blank = (): Project => ({
  id: crypto.randomUUID(),
  name: 'Untitled project',
  updatedAt: Date.now(),
  objects: [],
  light: DEFAULT_LIGHT
})

export const useProjects = create<ProjectsState>()((set, get) => {
  const commit = (projects: Project[]): void => {
    set({ projects })
    persist('projects', projects)
  }
  const show = (project: Project): void => {
    set({ currentId: project.id })
    useStudio.getState().open(project)
  }

  useStudio.subscribe(({ objects, light, physics: setup }, before) => {
    if (objects === before.objects && light === before.light && setup === before.physics) return
    const { projects, currentId } = get()
    const current = projects.find((project) => project.id === currentId)
    if (!current || (current.objects === objects && current.light === light && (current.physics ?? DEFAULT_PHYSICS) === setup)) return
    const { physics: _, ...rest } = current
    commit(
      projects.map((project) =>
        project === current ? { ...rest, objects, light, ...(setup === DEFAULT_PHYSICS ? {} : { physics: setup }), updatedAt: Date.now() } : project
      )
    )
  })

  return {
    projects: [],
    currentId: '',
    hydrate: (saved) => {
      const projects = saved.length > 0 ? saved : [blank()]
      set({ projects })
      const [latest] = projects.toSorted((a, b) => b.updatedAt - a.updatedAt)
      if (latest) show(latest)
    },
    create: () => {
      const project = blank()
      commit([project, ...get().projects])
      show(project)
    },
    createWith: (name, about, scene) => {
      const project = { ...blank(), name, about, ...scene }
      commit([project, ...get().projects])
      show(project)
    },
    open: (id) => {
      const project = get().projects.find((entry) => entry.id === id)
      if (project) show(project)
    },
    rename: (id, name) => {
      if (!name.trim()) return
      commit(
        get().projects.map((entry) => (entry.id === id ? { ...entry, name: name.trim() } : entry))
      )
    },
    describe: (id, about) => {
      const text = about.trim().slice(0, LIBRARY_LIMITS.about)
      commit(
        get().projects.map((entry) => {
          if (entry.id !== id) return entry
          const { about: _, ...rest } = entry
          return text ? { ...rest, about: text } : rest
        })
      )
    },
    duplicate: (id) => {
      const project = get().projects.find((entry) => entry.id === id)
      if (project) commit([{ ...project, id: crypto.randomUUID(), name: `${project.name} copy`, updatedAt: Date.now() }, ...get().projects])
    },
    replace: (project) => {
      const now = get().projects.find((entry) => entry.id === project.id)
      if (!now) return
      const next = { ...project, name: now.name }
      commit(get().projects.map((entry) => (entry === now ? next : entry)))
      if (next.id === get().currentId) show(next)
    },
    remove: (id) => {
      const rest = get().projects.filter((entry) => entry.id !== id)
      const projects = rest.length > 0 ? rest : [blank()]
      commit(projects)
      if (id === get().currentId && projects[0]) show(projects[0])
    }
  }
})
