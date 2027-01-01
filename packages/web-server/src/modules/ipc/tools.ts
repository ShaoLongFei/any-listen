import { constants, createCipheriv, createDecipheriv, privateDecrypt, publicEncrypt } from 'node:crypto'
import type http from 'node:http'
import { networkInterfaces } from 'node:os'

import { sign, verify } from 'jsonwebtoken'

import type { KeyInfo, Status } from './websocket'

export const getAddress = (): string[] => {
  const nets = networkInterfaces()
  const results: string[] = []

  for (const interfaceInfos of Object.values(nets)) {
    if (!interfaceInfos) continue
    // Skip over non-IPv4 and internal (i.e. 127.0.0.1) addresses
    for (const interfaceInfo of interfaceInfos) {
      if (interfaceInfo.family === 'IPv4' && !interfaceInfo.internal) {
        results.push(interfaceInfo.address)
      }
    }
  }
  return results
}

export const generateCode = (): string => {
  return Math.random().toString().substring(2, 8)
}

export const getIP = (request: http.IncomingMessage) => {
  let ip: string | undefined
  if (global.anylisten.config['upstreamProxy.enabled']) {
    const proxyIp = request.headers[global.anylisten.config['upstreamProxy.header']]
    // only the rightmost entry is set by the trusted upstream, anything to its left is client controlled
    if (typeof proxyIp == 'string' && proxyIp) ip = proxyIp.split(',').pop()!.trim()
  }
  ip ||= request.socket.remoteAddress

  return ip
}

export const aesEncrypt = (buffer: string | Buffer, key: string): string => {
  const cipher = createCipheriv('aes-128-ecb', Buffer.from(key, 'base64'), '')
  return Buffer.concat([cipher.update(buffer), cipher.final()]).toString('base64')
}

export const aesDecrypt = (text: string, key: string): string => {
  const decipher = createDecipheriv('aes-128-ecb', Buffer.from(key, 'base64'), '')
  return Buffer.concat([decipher.update(Buffer.from(text, 'base64')), decipher.final()]).toString()
}

export const rsaEncrypt = (buffer: Buffer, key: string): string => {
  return publicEncrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING }, buffer).toString('base64')
}

export const rsaDecrypt = (buffer: Buffer, key: string): Buffer => {
  return privateDecrypt({ key, padding: constants.RSA_PKCS1_OAEP_PADDING }, buffer)
}

export const sendStatus = (_status: Status) => {}

export const createToken = async (keyInfo: KeyInfo, key: string) =>
  new Promise<string>((resolve, reject) => {
    sign(
      keyInfo,
      key,
      {
        expiresIn: '3y',
      },
      (err, result) => {
        if (err) reject(err)
        else resolve(result!)
      }
    )
  })

export const verifyToken = async (token: string, key: string) =>
  new Promise<KeyInfo | null>((resolve, reject) => {
    verify(token, key, (err, decoded) => {
      if (err) reject(err)
      else resolve(decoded as KeyInfo | null)
    })
  })
