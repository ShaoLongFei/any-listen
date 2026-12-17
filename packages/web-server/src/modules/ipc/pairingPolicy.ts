export type AuthPath = 'pairing' | 'token'

/** Select passwordless device pairing when pairing metadata is sent, otherwise verify an existing session token. */
export const selectAuthPath = (_configuredPassword: string, hasPairingProof: boolean): AuthPath => {
  return hasPairingProof ? 'pairing' : 'token'
}
