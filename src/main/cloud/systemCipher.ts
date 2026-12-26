import { safeStorage } from 'electron'
import type { Cipher } from './vault'

/**
 * Keychain on macOS, DPAPI on Windows, GNOME Keyring or KWallet on Linux.
 *
 * On Linux without a keyring, Electron still reports that encryption is available,
 * but uses a password that is public in Chromium's source. Its output starts with
 * "v10", so a trial run is the only way to tell. (macOS uses "v10" for real encryption.)
 */
const FAKE_LINUX_PREFIX = 'v10'

export function createSystemCipher(): Cipher {
  const check = async (): Promise<boolean> => {
    try {
      if (!(await safeStorage.isAsyncEncryptionAvailable())) return false
      if (process.platform !== 'linux') return true
      const trial = await safeStorage.encryptStringAsync('trial')
      return trial.subarray(0, 3).toString('latin1') !== FAKE_LINUX_PREFIX
    } catch {
      return false
    }
  }
  let secure: Promise<boolean> | null = null

  return {
    // The answer can't change while the app runs, and asking may show a system prompt.
    isSecure: () => (secure ??= check()),
    seal: (text) => safeStorage.encryptStringAsync(text),
    open: async (sealed) => (await safeStorage.decryptStringAsync(sealed)).result
  }
}
