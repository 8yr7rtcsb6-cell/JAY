import { join } from 'node:path'
import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'

type Listener = (event: unknown, input: unknown) => unknown
const { handlers, listeners } = vi.hoisted(() => ({ handlers: new Map<string, Listener>(), listeners: new Map<string, Listener>() }))
vi.mock('electron', () => ({
  app: { isPackaged: true }, BrowserWindow: class {}, dialog: {}, shell: {}, systemPreferences: {}, protocol: {}, clipboard: {}, Notification: class {},
  ipcMain: {
    handle: (channel: string, run: Listener) => {
      if (handlers.has(channel)) throw new Error('Registered twice')
      handlers.set(channel, run)
    },
    removeHandler: (channel: string) => handlers.delete(channel),
    on: (channel: string, run: Listener) => listeners.set(channel, run),
    removeAllListeners: (channel: string) => listeners.delete(channel)
  }
}))
import { createGate } from '../src/main/ipc/register'
import { registerAuth } from '../src/main/ipc/auth'
import { fileFor, HEADERS, PAGE } from '../src/main/page'
import type { Portal } from '../src/main/account/portal'
import type { Auth } from '../src/main/security/auth'
import { isOwnPage } from '../src/main/window'

afterEach(() => {
  handlers.clear()
  listeners.clear()
})

describe('the window’s own address', () => {
  const root = join('/opt', 'jay', 'renderer')
  it('gives out JAY’s files and nothing else', () => {
    expect(fileFor(PAGE, root)).toEqual({ path: join(root, 'index.html'), type: 'text/html; charset=utf-8' })
    expect(fileFor('jay-app://window/assets/a.js', root)?.path).toBe(join(root, 'assets', 'a.js'))
    for (const url of [
      'jay-app://window/../../secret.json', 'jay-app://window/%2e%2e/%2e%2e/secret.json', 'jay-app://window/..%2f..%2fsecret.json', 'jay-app://window/%2e%2e%2f%2e%2e%2fetc/passwd.json', 'jay-app://window/..%5c..%5csecret.json',
      'jay-app://window/a%00.js', 'jay-app://window/%', 'jay-app://elsewhere/index.html', 'file:///etc/passwd', 'https://window/index.html', 'jay-app://window/', 'jay-app://window/key.pem', 'no address'
    ]) {
      const file = fileFor(url, root)
      // A browser takes out plain dots itself, so such an address may stay inside.
      if (file) expect(file.path.startsWith(`${root}/`), url).toBe(true)
      else expect(file, url).toBeNull()
    }
    expect(fileFor('jay-app://window/..%2f..%2fsecret.json', root)).toBeNull()
  })
  it('comes with strict headers', () => {
    const policy = HEADERS['Content-Security-Policy']
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).toContain("object-src 'none'")
    expect(policy.split('; ').find((rule) => rule.startsWith('script-src'))).toBe("script-src 'self' 'wasm-unsafe-eval'")
    expect(policy).not.toMatch(/https?:|\*|'unsafe-eval'/)
  })
  it('is the only page that counts as JAY', () => {
    expect(isOwnPage(PAGE)).toBe(true)
    expect(isOwnPage(`${PAGE}#studio`)).toBe(true)
    for (const url of ['jay-app://window.evil/index.html', 'https://example.com', `${PAGE}.evil`, 'file:///index.html', '', 'about:blank']) expect(isOwnPage(url), url).toBe(false)
  })
})

describe('calls into the main process', () => {
  const mainFrame = { url: PAGE }
  const window = { webContents: { mainFrame } }
  const gate = (): { gate: ReturnType<typeof createGate>; onStranger: ReturnType<typeof vi.fn> } => {
    const onStranger = vi.fn()
    return { gate: createGate({ getWindow: () => window as never, onStranger }), onStranger }
  }
  it('are answered for JAY’s own top frame only, and others are reported', async () => {
    const { gate: own, onStranger } = gate()
    const run = vi.fn(() => 'answer')
    own.handle('secret', run)
    expect(await handlers.get('secret')?.({ senderFrame: mainFrame }, 1)).toBe('answer')
    for (const senderFrame of [null, { url: PAGE }, { url: 'https://example.com' }]) await expect(handlers.get('secret')?.({ senderFrame }, 1)).rejects.toThrow('unknown sender')
    mainFrame.url = 'https://example.com'
    await expect(handlers.get('secret')?.({ senderFrame: mainFrame }, 1)).rejects.toThrow('unknown sender')
    mainFrame.url = PAGE
    expect(run).toHaveBeenCalledTimes(1)
    expect(onStranger).toHaveBeenCalledTimes(4)
  })
  it('find nothing any more once the account is closed', () => {
    const { gate: own } = gate()
    own.handle('a', () => 1)
    own.listen('b', () => 1)
    own.close()
    expect([handlers.size, listeners.size]).toEqual([0, 0])
    own.handle('a', () => 2)
    expect(handlers.size).toBe(1)
  })
  it('get no details of a fault, and none reach the log', async () => {
    const { gate: own } = gate()
    const told = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    registerAuth(own.handle, {} as Auth, { signIn: async () => Promise.reject(new Error('open /home/ada/secret with hunter2')) } as unknown as Portal, () => undefined)
    const call = (channel: string, input?: unknown): unknown => handlers.get(channel)?.({ senderFrame: mainFrame }, input)
    const reply = await call('auth:sign-in', { email: 'a@b.cd', password: 'hunter2' })
    expect(reply).toEqual({ ok: false, message: expect.stringContaining('didn’t work') as string })
    expect(JSON.stringify([reply, told.mock.calls])).not.toMatch(/hunter2|\/home\/ada/)
    // Signed out, these are all there is.
    expect([...handlers.keys()].every((name) => /^(auth|security):/.test(name))).toBe(true)
    told.mockRestore()
  })
})

describe('the source', () => {
  const files = (folder: string): string[] =>
    readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name)).map((entry) => join(entry.parentPath, entry.name))
  const code = (folder: string): [string, string][] => files(folder).map((file) => [file, readFileSync(file, 'utf8')])

  it('keeps the window sandboxed and apart from Node', () => {
    const text = readFileSync('src/main/window.ts', 'utf8')
    for (const setting of ['contextIsolation: true', 'nodeIntegration: false', 'sandbox: true', 'webSecurity: true', 'webviewTag: false']) expect(text).toContain(setting)
    expect(readFileSync('src/main/index.ts', 'utf8')).toContain('app.enableSandbox()')
  })
  it('never turns text into code or raw HTML, and never stores anything in the browser', () => {
    for (const [file, text] of [...code('src/renderer'), ...code('src/main'), ...code('src/preload')]) {
      expect(text, file).not.toMatch(/dangerouslySetInnerHTML|\beval\(|new Function\(|\.innerHTML|insertAdjacentHTML|document\.write/)
      expect(text, file).not.toMatch(/localStorage|sessionStorage|indexedDB/)
    }
  })
  it('gives the window only named calls, never a general one', () => {
    const text = readFileSync('src/preload/index.ts', 'utf8')
    expect(text.match(/exposeInMainWorld/g)).toHaveLength(1)
    expect(text).not.toMatch(/exposeInMainWorld\([^)]*ipcRenderer/)
    // Every channel is a fixed name from the shared list.
    for (const [, channel = ''] of text.matchAll(/ipcRenderer\.(?:invoke|send)\(([^,)]+)/g)) expect(channel).toMatch(/^IPC\.\w+$/)
  })
})
