import { isRecord } from '../services/guards'


function varint(value: number): Buffer {
  const bytes: number[] = []
  while (value > 127) {
    bytes.push((value & 127) | 128)
    value >>>= 7
  }
  return Buffer.from([...bytes, value])
}

/** One length-prefixed protobuf field. */
const field = (id: number, content: Buffer): Buffer =>
  Buffer.concat([varint((id << 3) | 2), varint(content.length), content])

const METADATA_FIELD = 14

/**
 * Piper keeps a voice's settings in a separate file, but sherpa-onnx looks for
 * them inside the model. ONNX files are protobuf messages, in which fields may
 * follow in any order, so they can simply be added at the end.
 */
export function prepareVoice(json: string): { metadata: Buffer; tokens: string } {
  const config: unknown = JSON.parse(json)
  if (!isRecord(config) || !isRecord(config['audio']) || !isRecord(config['phoneme_id_map'])) {
    throw new Error('This voice has an unknown format.')
  }
  const entries = {
    model_type: 'vits',
    comment: 'piper',
    language: 'English',
    voice: readAccent(config),
    has_espeak: 1,
    n_speakers: config['num_speakers'] ?? 1,
    sample_rate: config['audio']['sample_rate']
  }
  const metadata = Object.entries(entries).map(([key, value]) =>
    field(METADATA_FIELD, Buffer.concat([field(1, Buffer.from(key)), field(2, Buffer.from(String(value)))]))
  )
  const tokens = Object.entries(config['phoneme_id_map'])
    // sherpa-onnx refuses tokens of more than one character.
    .filter(([sound]) => [...sound].length === 1)
    .map(([sound, ids]) => `${sound} ${Array.isArray(ids) ? ids[0] : ids}\n`)
  return { metadata: Buffer.concat(metadata), tokens: tokens.join('') }
}

function readAccent(config: Record<string, unknown>): string {
  const espeak = config['espeak']
  return isRecord(espeak) && typeof espeak['voice'] === 'string' ? espeak['voice'] : 'en-us'
}

export const accentOf = (json: string): string => {
  const config: unknown = JSON.parse(json)
  return isRecord(config) ? readAccent(config) : 'en-us'
}

const CURRENCIES: Record<string, string> = { $: 'dollars', '€': 'euros', '£': 'pounds' }

/** Splits text at punctuation, because espeak-ng drops the marks that give a sentence its melody. */
export function toClauses(text: string): { words: string; mark: string }[] {
  const readable = text.replace(
    /([$€£])\s?(\d[\d,]*(?:\.\d+)?)/g,
    (_, sign: string, amount: string) => `${amount} ${CURRENCIES[sign]}`
  )
  const clauses: { words: string; mark: string }[] = []
  for (const [, words = '', mark = ''] of readable.matchAll(/(.+?)(?:([.,!?;:])[.,!?;:]*(?=\s|$)|$)/gs)) {
    if (/[\p{L}\p{N}]/u.test(words)) clauses.push({ words: words.trim(), mark })
  }
  return clauses
}
