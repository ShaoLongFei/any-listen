import { deflate, gunzip, gzip, inflate, constants as zlibConstants } from 'node:zlib'

import { randomBytes as getRandomBytes, toMD5, toSha1, toSha256, toSha512 } from '@any-listen/nodejs'
import { request as rawRequest } from '@any-listen/nodejs/request'

import type { ExtensionContext, ExtensionHostContext } from '../worker/extensionService/internalExtension/extensions/type'
import { extensionState } from '../worker/extensionService/state'
import {
  utils_aes_decrypt,
  utils_aes_encrypt,
  utils_iconv_decode,
  utils_iconv_encode,
  utils_rsa_decrypt,
  utils_rsa_encrypt,
} from '../worker/extensionService/vm/hostContext/hostFuncs'
import { formatCatalogMessage, getCatalogI18nMessages } from './i18n'
import { normalizeCatalogResult } from './normalize'
import { initOnlineMetadataProvider } from './providerBundle.js'

export const CATALOG_EXTENSION_ID = 'online-metadata'
export const CATALOG_VERSION = '0.4.13'

const CATALOG_PLATFORMS = ['kg', 'kw', 'wy', 'tx', 'mg'] as const
const CATALOG_CAPABILITIES = [
  'musicSearch',
  'musicPic',
  'musicLyric',
  'songlistSearch',
  'songlist',
  'topSongs',
  'tipSearch',
  'hotSearch',
  'musicComment',
] as const

export const pkg: AnyListen.Extension.Manifest = {
  id: CATALOG_EXTENSION_ID,
  name: 'Online Metadata',
  description: '{description}',
  icon: '',
  version: CATALOG_VERSION,
  target_engine: '1.3.0',
  author: 'Any Listen Built-in',
  homepage: '',
  license: 'Apache-2.0',
  categories: [],
  tags: [],
  grant: ['internet'],
  contributes: {
    resource: CATALOG_PLATFORMS.map((id) => ({
      id,
      name: `{${id}Name}`,
      resource: [...CATALOG_CAPABILITIES],
    })),
  },
  main: '',
  publicKey: '',
}

const FINISH_FLUSH_MAP = {
  Z_FINISH: zlibConstants.Z_FINISH,
  Z_SYNC_FLUSH: zlibConstants.Z_SYNC_FLUSH,
} as const

const runZlib = (
  fn: typeof deflate | typeof inflate | typeof gzip | typeof gunzip,
  data: Buffer,
  finishFlush?: keyof typeof FINISH_FLUSH_MAP
) =>
  new Promise<Buffer>((resolve, reject) => {
    fn(data, { finishFlush: finishFlush ? FINISH_FLUSH_MAP[finishFlush] : undefined }, (err, buf) => {
      if (err) reject(err)
      else resolve(buf)
    })
  })

const createNativeHostApi = (options: {
  getLocale: () => string
  logcat?: { info: (...a: any[]) => void; warn: (...a: any[]) => void; error: (...a: any[]) => void }
  requestFn?: typeof rawRequest
  onRegisterResourceAction: (actions: Record<string, (params: any) => Promise<any>>) => void
}) => {
  const req = options.requestFn ?? rawRequest
  const log = options.logcat ?? {
    info: (...args: any[]) => console.log('[catalog]', ...args),
    warn: (...args: any[]) => console.warn('[catalog]', ...args),
    error: (...args: any[]) => console.error('[catalog]', ...args),
  }

  return {
    env: { version: '1.3.0' },
    logcat: log,
    t: (key: string, params?: Record<string, string | number>) => formatCatalogMessage(options.getLocale(), key, params),
    registerResourceAction: (actions: Record<string, (params: any) => Promise<any>>) => {
      options.onRegisterResourceAction(actions)
    },
    request: async (url: string, opts: Record<string, any> = {}) => {
      const cloned = structuredClone(opts)
      const resp = await req(url, {
        method: cloned.method,
        headers: cloned.headers,
        query: cloned.query,
        json: cloned.json,
        form: cloned.form,
        binary: cloned.binary,
        formdata: cloned.formdata,
        needRaw: cloned.needRaw,
        text: cloned.text,
        xml: cloned.xml,
        timeout: cloned.timeout ?? 15_000,
        maxRedirect: cloned.maxRedirect,
      })
      return {
        body: resp.body,
        headers: resp.headers,
        raw: resp.raw,
        statusCode: resp.statusCode,
        history: resp.history,
      }
    },
    utils: {
      crypto: {
        async aesEncrypt(mode: AnyListen.ExtensionVM.AES_MODE, data: Uint8Array | string, key: Uint8Array | string, iv: Uint8Array | string) {
          return utils_aes_encrypt(mode, data, key, iv)
        },
        async aesDecrypt(
          mode: AnyListen.ExtensionVM.AES_MODE,
          data: Uint8Array | string,
          key: Uint8Array | string,
          iv: Uint8Array | string,
          encoding?: AnyListen.ExtensionVM.EncryptEncoding
        ) {
          return utils_aes_decrypt(mode, data, key, iv, encoding)
        },
        async rsaEncrypt(mode: AnyListen.ExtensionVM.RSA_PADDING, data: Uint8Array | string, key: Uint8Array | string) {
          return utils_rsa_encrypt(mode, data, key)
        },
        async rsaDecrypt(
          mode: AnyListen.ExtensionVM.RSA_PADDING,
          data: Uint8Array | string,
          key: Uint8Array | string,
          encoding?: AnyListen.ExtensionVM.EncryptEncoding
        ) {
          return utils_rsa_decrypt(mode, data, key, encoding)
        },
        async md5(data: Uint8Array | string) {
          return toMD5(typeof data === 'string' ? data : new Uint8Array(data))
        },
        async sha1(data: Uint8Array | string) {
          return toSha1(typeof data === 'string' ? data : new Uint8Array(data))
        },
        async sha256(data: Uint8Array | string) {
          return toSha256(typeof data === 'string' ? data : new Uint8Array(data))
        },
        async sha512(data: Uint8Array | string) {
          return toSha512(typeof data === 'string' ? data : new Uint8Array(data))
        },
        async randomBytes(size: number) {
          return new Uint8Array(getRandomBytes(size))
        },
      },
      dataConverter: async (
        input: string | Uint8Array,
        format: 'base64' | 'hex' | 'utf-8' = 'utf-8',
        toFormat: 'binary' | 'base64' | 'hex' | 'utf-8' = 'binary'
      ) => {
        if (typeof input === 'string') {
          const buf = Buffer.from(input, format)
          return toFormat === 'binary' ? new Uint8Array(buf) : buf.toString(toFormat)
        }
        return Buffer.from(new Uint8Array(input)).toString(format)
      },
      iconv: {
        async decode(data: Uint8Array | Uint16Array, encoding: string) {
          return utils_iconv_decode(data, encoding)
        },
        async encode(data: string, encoding: string) {
          return utils_iconv_encode(data, encoding)
        },
      },
      zlib: {
        async deflate(data: Uint8Array | string, encoding: 'base64' | 'binary' = 'binary', opts: { finishFlush?: keyof typeof FINISH_FLUSH_MAP } = {}) {
          const buf = await runZlib(deflate, typeof data === 'string' ? Buffer.from(data) : Buffer.from(data), opts.finishFlush)
          return encoding === 'base64' ? buf.toString('base64') : new Uint8Array(buf)
        },
        async inflate(data: Uint8Array | string, encoding: 'utf-8' | 'binary' = 'binary', opts: { finishFlush?: keyof typeof FINISH_FLUSH_MAP } = {}) {
          const buf = await runZlib(inflate, typeof data === 'string' ? Buffer.from(data, 'base64') : Buffer.from(data), opts.finishFlush)
          return encoding === 'utf-8' ? buf.toString('utf-8') : new Uint8Array(buf)
        },
        async gzip(data: Uint8Array | string, encoding: 'base64' | 'binary' = 'binary', opts: { finishFlush?: keyof typeof FINISH_FLUSH_MAP } = {}) {
          const buf = await runZlib(gzip, typeof data === 'string' ? Buffer.from(data) : Buffer.from(data), opts.finishFlush)
          return encoding === 'base64' ? buf.toString('base64') : new Uint8Array(buf)
        },
        async gunzip(data: Uint8Array | string, encoding: 'utf-8' | 'binary' = 'binary', opts: { finishFlush?: keyof typeof FINISH_FLUSH_MAP } = {}) {
          const buf = await runZlib(gunzip, typeof data === 'string' ? Buffer.from(data, 'base64') : Buffer.from(data), opts.finishFlush)
          return encoding === 'utf-8' ? buf.toString('utf-8') : new Uint8Array(buf)
        },
      },
    },
  }
}

export interface BuiltInCatalogEngine {
  resourceAction: <T extends keyof AnyListen.IPCExtension.ResourceAction>(
    action: T,
    params: Parameters<AnyListen.IPCExtension.ResourceAction[T]>[0]
  ) => Promise<Awaited<ReturnType<AnyListen.IPCExtension.ResourceAction[T]>>>
}

export const createBuiltInCatalog = (options?: {
  getLocale?: () => string
  logcat?: { info: (...a: any[]) => void; warn: (...a: any[]) => void; error: (...a: any[]) => void }
  requestFn?: typeof rawRequest
}): BuiltInCatalogEngine => {
  let registeredActions: Record<string, (params: any) => Promise<any>> | null = null
  const api = createNativeHostApi({
    getLocale: options?.getLocale ?? (() => extensionState.locale || 'zh-cn'),
    logcat: options?.logcat,
    requestFn: options?.requestFn,
    onRegisterResourceAction(actions) {
      registeredActions = actions
    },
  })
  initOnlineMetadataProvider(api)

  return {
    async resourceAction(action, params) {
      if (!registeredActions || typeof registeredActions[action] !== 'function') {
        throw new Error(`Built-in catalog action not supported: ${String(action)}`)
      }
      const raw = await registeredActions[action](params)
      return normalizeCatalogResult(action, params as Record<string, any>, raw)
    },
  }
}

let singletonCatalog: BuiltInCatalogEngine | null = null

export const getBuiltInCatalog = (): BuiltInCatalogEngine => {
  singletonCatalog ??= createBuiltInCatalog()
  return singletonCatalog
}

export const getI18nMessages = (locale?: string) => getCatalogI18nMessages(locale)

export const setup = async (
  _extension: AnyListen.Extension.Extension,
  context: ExtensionHostContext
): Promise<ExtensionContext> => {
  singletonCatalog = createBuiltInCatalog({
    getLocale: () => extensionState.locale || 'zh-cn',
    logcat: context.logcat,
  })
  return {
    resourceAction(action, params) {
      return singletonCatalog!.resourceAction(action, params)
    },
  }
}
