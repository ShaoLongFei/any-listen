export type AuthPath = 'pairing' | 'token' | 'reject'

/** Select the auth path before any client proof is combined with configuration. */
export const selectAuthPath = (configuredPassword: string, hasSalt: boolean): AuthPath => {
  if (hasSalt) return configuredPassword.length > 0 ? 'pairing' : 'reject'
  return 'token'
}
