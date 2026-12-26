/** Errs on the high side: English is nearer four bytes per token. */
export const estimateTokens = (text: string): number => Math.ceil(Buffer.byteLength(text) / 3)
