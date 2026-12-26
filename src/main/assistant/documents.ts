import { isCloudModel, modelLabel, parseCloudModel } from '@shared/providers'
import type { ChatTurn, ProviderStatus, Settings } from '@shared/types'
import type { DocumentText } from '../computer/desk'
import { staysHere } from './pictures'
import { ProviderError } from './providers/types'

/** About twelve pages for a model on this computer, which has little room, and forty for the large ones. */
const ROOM = { local: 36_000, cloud: 120_000 }

export type TextOf = (ref: string, reader: { model: string; company: string | null }, question: string, room: number) => Promise<DocumentText>

/** Who may read, in order. As with pictures, only a model on this computer can step in for the chosen one. */
export function chooseReaders(viewer: string | undefined, { models, cloud, activeModel }: ProviderStatus, settings: Pick<Settings, 'smart' | 'endpoint'>): string[] {
  if (!viewer) throw new ProviderError('failed', 'Choose who may read the document first.')
  if (![...models, ...cloud].includes(viewer)) throw new ProviderError('failed', `${modelLabel(viewer)} isn’t available right now. Add the document again and choose another model.`)
  if (!isCloudModel(viewer) || settings.smart.fallback === 'none') return [viewer]
  const local = models.filter((model) => staysHere(model, settings))
  const standIn = activeModel && local.includes(activeModel) ? activeModel : local[0]
  return standIn ? [viewer, standIn] : [viewer]
}

const wrap = ({ name, text, note }: DocumentText): string =>
  // Taken out of the text, so a document can't pretend to end early and speak as the user.
  `<document name=${JSON.stringify(name)}${note ? ` parts=${JSON.stringify(note)}` : ''}>\n${text.replace(/<\/?document\b/gi, '‹document')}\n</document>`

interface Permission {
  viewer: string | undefined
  settings: Pick<Settings, 'smart' | 'endpoint'>
  textOf: TextOf
}

/**
 * Puts the text of documents into the messages for one model. New ones go to the model the user
 * chose. Earlier ones go only to models on this computer. Returns what to tell about long ones.
 */
export async function withDocuments(turns: ChatTurn[], model: string, { viewer, settings, textOf }: Permission): Promise<{ turns: ChatTurn[]; notes: string[] }> {
  const question = turns.at(-1)?.content ?? ''
  const here = staysHere(model, settings)
  const company = here ? null : (parseCloudModel(model)?.provider.company ?? new URL(settings.endpoint).host)
  const notes: string[] = []
  const filled = await Promise.all(turns.map(async (turn, index): Promise<ChatTurn> => {
    const { documents, ...rest } = turn
    if (!documents?.length) return rest
    const isNew = index === turns.length - 1
    const missing = (name: string): string => `[The user shared the document ${JSON.stringify(name)} here. You can’t read it now. If you need it, ask them to add it again.]`
    if (!here && !(isNew && model === viewer)) return { ...rest, content: `${rest.content}\n\n${documents.map(({ name }) => missing(name)).join('\n')}` }
    const room = Math.floor((isCloudModel(model) ? ROOM.cloud : ROOM.local) / documents.length)
    const texts = await Promise.all(documents.map(async ({ ref, name }) => {
      try {
        const document = await textOf(ref, { model: modelLabel(model), company }, question, room)
        if (document.note) notes.push(documents.length > 1 ? `${document.name}: ${document.note}` : document.note)
        return wrap(document)
      } catch (error) {
        // One from earlier may be gone by now. A new one that fails is why the user is asking.
        if (isNew) throw error
        return missing(name)
      }
    }))
    return { ...rest, content: `${texts.join('\n\n')}\n\n${rest.content}` }
  }))
  return { turns: filled, notes }
}
