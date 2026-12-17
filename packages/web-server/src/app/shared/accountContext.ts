import { AsyncLocalStorage } from 'node:async_hooks'

const ACCOUNT_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/

const accountStorage = new AsyncLocalStorage<string>()

export const sanitizeAccountId = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return ACCOUNT_ID_REGEX.test(trimmed) ? trimmed : null
}

export const runWithAccountContext = <T>(accountId: string | undefined, fn: () => T): T => {
  const safeId = sanitizeAccountId(accountId)
  if (!safeId) return fn()
  return accountStorage.run(safeId, fn)
}

export const getCurrentAccountId = (): string | undefined => {
  return accountStorage.getStore()
}
