import type { ComputerDesk } from '../src/main/computer/desk'

/** For tests that have nothing to do with the user's computer. Nothing may reach it from there. */
export const noComputer: Pick<ComputerDesk, 'propose' | 'known' | 'textOf'> = {
  known: () => ({ apps: [], folders: [] }),
  propose: async () => {
    throw new Error('Nothing here may ask for the computer')
  },
  textOf: async () => {
    throw new Error('Nothing here may read a document')
  }
}
