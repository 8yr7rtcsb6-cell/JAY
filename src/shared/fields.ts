/** Thrown when a value isn't allowed. The message is written for people and for the AI model that made it. */
export class Refusal extends Error {}

/**
 * One value in a structured command. The JSON schema tells an AI model what to write, and `read`
 * decides whether to believe it. They sit side by side so they can't drift apart.
 */
export interface Field<T> {
  schema: object
  read: (value: unknown, name: string) => T
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const show = (value: unknown): string => (JSON.stringify(value) ?? String(value)).slice(0, 60)

function refuse(name: string, wanted: string, value: unknown): never {
  throw new Refusal(`"${name}" has to be ${wanted}, not ${show(value)}`)
}

export const number = (min: number, max: number): Field<number> => ({
  schema: { type: 'number', minimum: min, maximum: max },
  read: (value, name) =>
    typeof value === 'number' && value >= min && value <= max ? value : refuse(name, `a number from ${min} to ${max}`, value)
})

export const whole = (min: number, max: number): Field<number> => ({
  schema: { type: 'integer', minimum: min, maximum: max },
  read: (value, name) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
      ? value
      : refuse(name, `a whole number from ${min} to ${max}`, value)
})

export const flag: Field<boolean> = {
  schema: { type: 'boolean' },
  read: (value, name) => (typeof value === 'boolean' ? value : refuse(name, 'true or false', value))
}

export const oneOf = <const T extends readonly string[]>(options: T): Field<T[number]> => ({
  schema: { type: 'string', enum: options },
  read: (value, name) => options.find((option) => option === value) ?? refuse(name, `one of ${options.join(', ')}`, value)
})

/** One line of plain text. Control characters would let it pose as something else. */
export const text = (longest: number): Field<string> => ({
  schema: { type: 'string', minLength: 1, maxLength: longest },
  read: (value, name) => {
    const line = typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() : ''
    return line && line.length <= longest ? line : refuse(name, `text of 1 to ${longest} characters`, value)
  }
})

export const listOf = <T>(field: Field<T>, most: number): Field<T[]> => ({
  schema: { type: 'array', items: field.schema, minItems: 1, maxItems: most },
  read: (value, name) =>
    Array.isArray(value) && value.length > 0 && value.length <= most
      ? value.map((entry: unknown) => field.read(entry, name))
      : refuse(name, `a list of 1 to ${most} entries`, value)
})

/** Three numbers in a fixed order. Null leaves one open. */
export type Triple = [number | null, number | null, number | null]

export const triple = (field: Field<number>): Field<Triple> => ({
  schema: { type: 'array', items: { anyOf: [field.schema, { type: 'null' }] }, minItems: 3, maxItems: 3 },
  read: (value, name) => {
    if (!Array.isArray(value) || value.length !== 3) return refuse(name, 'a list of three numbers', value)
    const [a, b, c] = value.map((entry: unknown) => (entry === null ? null : field.read(entry, name)))
    return [a ?? null, b ?? null, c ?? null]
  }
})

type Fields = Record<string, Field<unknown>>
type Read<F> = F extends Field<infer T> ? T : never

export interface Shape<Must extends Fields, May extends Fields> {
  must: Must
  may: May
}
export type ReadShape<S> = S extends Shape<infer Must, infer May>
  ? { [K in keyof Must]: Read<Must[K]> } & { [K in keyof May]?: Read<May[K]> }
  : never

export const shape = <Must extends Fields, May extends Fields>(must: Must, may: May): Shape<Must, May> => ({ must, may })

export function schemaOf({ must, may }: Shape<Fields, Fields>, constants: Record<string, string>): object {
  const fixed = Object.entries(constants).map(([name, value]) => [name, { type: 'string', enum: [value] }])
  const own = Object.entries({ ...must, ...may }).map(([name, { schema }]) => [name, schema])
  return {
    type: 'object',
    properties: Object.fromEntries([...fixed, ...own]) as object,
    required: [...Object.keys(constants), ...Object.keys(must)],
    additionalProperties: false
  }
}

/** Copies only what the shape names. Anything unknown is refused, never passed along. */
export function readShape({ must, may }: Shape<Fields, Fields>, value: Record<string, unknown>): Record<string, unknown> {
  const all: Fields = { ...must, ...may }
  const given = Object.entries(value).filter(([, entry]) => entry !== null && entry !== undefined)
  const result: Record<string, unknown> = {}
  for (const [name, entry] of given) {
    const field = Object.hasOwn(all, name) ? all[name] : undefined
    if (!field) throw new Refusal(`"${name.slice(0, 40)}" isn’t allowed here. Allowed: ${Object.keys(all).join(', ')}`)
    result[name] = field.read(entry, name)
  }
  const missing = Object.keys(must).find((name) => !(name in result))
  if (missing) throw new Refusal(`"${missing}" is missing`)
  return result
}
