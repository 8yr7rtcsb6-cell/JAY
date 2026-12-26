import { version } from '../../package.json'

/** What this release is called. The number comes from package.json, so they can't differ. */
export const RELEASE = { name: 'JAY Mark I', version, stage: 'Public beta' } as const
