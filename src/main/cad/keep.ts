/** What the rest of JAY needs to know about kept bodies, without loading the engine. */

export const MARK = 'JAY BODY 1\n'
export const isOwnBody = (bytes: Uint8Array): boolean => Buffer.from(bytes.subarray(0, MARK.length)).toString('latin1') === MARK
/** The name a body goes by. */
export const bodyKey = ({ source, index }: { source: string; index: number }): string => `${source}/${index}`
