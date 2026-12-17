import type { KeyInfo } from './ws'

const KEY_NAME = 'IPC_CLIENT_KEY_'
const DEVICE_KEY_NAME = 'ANY_LISTEN_DEVICE_ID_'
const DEVICE_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/

const getId = (serverId: string) => `${KEY_NAME}${serverId}`
const getDeviceKeyName = (serverId: string) => `${DEVICE_KEY_NAME}${serverId}`

const generateDeviceId = () => {
  // crypto.randomUUID requires a secure context; generate hex via getRandomValues so plain HTTP LAN hosts work too.
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    return `dev_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
  }
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`
}

export const getDeviceId = async (serverId: string): Promise<string> => {
  const key = getDeviceKeyName(serverId)
  const existing = localStorage.getItem(key)
  if (existing && DEVICE_ID_REGEX.test(existing)) return existing
  const created = generateDeviceId()
  localStorage.setItem(key, created)
  return created
}

export const resetDeviceId = async (serverId: string): Promise<string> => {
  const created = generateDeviceId()
  localStorage.setItem(getDeviceKeyName(serverId), created)
  return created
}

export const getAuthKey = async (serverId: string) => {
  const info = localStorage.getItem(getId(serverId))
  return info ? (JSON.parse(info) as KeyInfo) : null
}
export const setAuthKey = async (serverId: string, keyInfo: KeyInfo) => {
  localStorage.setItem(getId(serverId), JSON.stringify(keyInfo))
}
export const removeAuthKey = async (serverId: string) => {
  localStorage.removeItem(getId(serverId))
}
