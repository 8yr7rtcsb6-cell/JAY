import type { BrowserWindow } from 'electron'
import { LOGIN_IDS, type LoginId } from '@shared/account'
import { IPC } from '@shared/ipc'
import { isBilling, isSold, readChoice, type Billing, type PlanChoice, type SoldPlan } from '@shared/plans'
import { parseTeamAction } from '@shared/team'
import type { Account } from '../account/account'
import { isRecord } from '../services/guards'
import { parseAccountId, parseNewPassword } from './auth'
import { parseCredentials, reply } from './cloudCopy'

type Handle = (channel: string, run: (window: BrowserWindow, input: unknown) => unknown) => void

export function parseLogin(value: unknown): LoginId {
  const login = LOGIN_IDS.find((id) => id === value)
  if (!login) throw new TypeError('Unknown way to sign in')
  return login
}

export function parsePlanChoice(value: unknown): Pick<PlanChoice, 'plan' | 'billing'> {
  const choice = readChoice(isRecord(value) ? { ...value, at: 0 } : null)
  if (!choice) throw new TypeError('Unknown plan')
  return choice
}

export function parseOrder(value: unknown): { plan: SoldPlan; billing: Billing } {
  const { plan, billing } = isRecord(value) ? value : {}
  if (!isSold(plan) || !isBilling(billing)) throw new TypeError('Nothing that is sold')
  return { plan, billing }
}

export function registerAccount(handle: Handle, account: Account): void {
  handle(IPC.accountState, () => reply(account.state))
  handle(IPC.accountLogins, () => reply(account.logins))
  handle(IPC.accountSignIn, (_, input) => reply(async () => account.signIn(parseCredentials(input))))
  handle(IPC.accountSignInWith, (window, input) =>
    reply(async () => {
      const state = await account.signInWith(parseLogin(input))
      // The browser is in front now, so JAY says that it goes on here.
      if (!window.isDestroyed()) window.focus()
      return state
    })
  )
  handle(IPC.accountForgot, (window, input) =>
    reply(async () => {
      const state = await account.forgot(parseCredentials({ email: input, password: '' }).email)
      if (!window.isDestroyed()) window.focus()
      return state
    })
  )
  handle(IPC.accountPassword, (_, input) => reply(async () => account.setPassword(parseNewPassword(input))))
  handle(IPC.accountConfirm, (window) =>
    reply(async () => {
      const state = await account.confirm()
      if (!window.isDestroyed()) window.focus()
      return state
    })
  )
  handle(IPC.accountSessions, () => reply(account.sessions))
  handle(IPC.accountEndSession, (_, input) => reply(async () => account.endSession(parseAccountId(input))))
  handle(IPC.accountSignOutAll, () => reply(account.signOutEverywhere))
  handle(IPC.accountCancel, () => account.cancel())
  handle(IPC.accountSignOut, () => reply(account.signOut))
  handle(IPC.accountChoose, (_, input) => reply(async () => account.choose(parsePlanChoice(input))))
  handle(IPC.accountBuy, (window, input) =>
    reply(async () => {
      const isPaid = await account.buy(parseOrder(input))
      if (isPaid && !window.isDestroyed()) window.focus()
      return isPaid
    })
  )
  handle(IPC.accountManage, () => reply(account.manage))
  handle(IPC.accountTeam, (_, input) => reply(async () => account.team(parseTeamAction(input))))
}
