const DEFAULT_SCOPE = '__default__'

interface AccountScopeProvider {
  getScope: () => string | undefined
  runInScope: <T>(scope: string, fn: () => T) => T
}

let provider: AccountScopeProvider | null = null

export const setAccountScopeProvider = (next: AccountScopeProvider | null) => {
  provider = next
}

export const getCurrentAccountScope = (): string => {
  return provider?.getScope() ?? DEFAULT_SCOPE
}

export const isDefaultAccountScope = (scope: string): boolean => {
  return scope === DEFAULT_SCOPE
}

export const runInAccountScope = <T>(scope: string, fn: () => T): T => {
  if (!provider || scope === DEFAULT_SCOPE) return fn()
  return provider.runInScope(scope, fn)
}
