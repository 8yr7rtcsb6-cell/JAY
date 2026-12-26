/** Something the user should read, such as a folder that is gone. Anything else is a fault. */
export class ComputerError extends Error {}

/** What the system says, in words people can use. */
export function inWords(error: unknown): string | null {
  if (error instanceof ComputerError) return error.message
  const code = error instanceof Error && 'code' in error ? String(error.code) : ''
  if (code === 'ENOENT') return 'It isn’t there any more.'
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return 'This computer doesn’t allow JAY to do that there.'
  if (code === 'ENOSPC') return 'There’s no room left on this disk.'
  if (code === 'EEXIST') return 'Something with that name is already there. JAY never replaces it.'
  return null
}
