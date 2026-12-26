import { createSafe, type Safe } from '../src/main/security/safe'
import { createSeal, type Seal } from '../src/main/security/seal'
import { createJsonFile, type JsonFile } from '../src/main/services/jsonFile'

/** The same key for the same number. */
export const testSeal = (key = 7): Seal => createSeal(Buffer.alloc(32, key))
export const testSafe = (root: string, key = 7): Safe => createSafe(root, testSeal(key))
export const plainFile = (path: string): JsonFile => createJsonFile(path)
