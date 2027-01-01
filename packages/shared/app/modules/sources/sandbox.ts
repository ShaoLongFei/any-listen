import vm from 'node:vm'

import { request as rawRequest } from '@koda/nodejs/request'
import { createMessage2Call } from 'message2call'

export interface LXScriptInfo {
  id: string
  name: string
  fileName: string
  fileDesc: string
  version: string
  author: string
  description: string
  homepage: string
  allowShowUpdateAlert: boolean
}

export interface SandboxInstance {
  readonly id: string
  readonly info: LXScriptInfo
  readonly sources: Record<string, string[]> | null
  waitForInit: (timeoutMs?: number) => Promise<Record<string, string[]> | null>
  getMusicUrl: (lxMusicInfo: unknown, quality: string) => Promise<string>
  destroy: () => void
}

interface IsolateRemote {
  setEnabledSourceLogout: (enabled: boolean) => Promise<void>
  setupEnv: (info: LXScriptInfo, rawScript: string) => Promise<void>
  getMusicUrl: (musicInfo: unknown, type: string) => Promise<string>
}

const MAX_TIMERS_PER_SANDBOX = 1000
const VM_EXEC_TIMEOUT_MS = 10_000

const HOST_BOOTSTRAP_CODE = `(() => {
  const hostObj = globalThis.hostObj
  delete globalThis.hostObj
  globalThis.postMessage = (message) => {
    hostObj.onmessage(JSON.stringify(message))
  }

  const timeouts = new Map()
  let handleMessage

  const contextObj = {
    onmessage: (message) => {
      message = JSON.parse(message)
      if (handleMessage) {
        try {
          handleMessage(message)
        } catch {}
      }
    },
    tiggerTimeout: (id, type) => {
      const timeout = timeouts.get(id)
      if (timeout) {
        if (type == 'timeout') timeouts.delete(id)
        try {
          timeout()
        } catch {}
      }
    },
  }
  globalThis.contextObj = contextObj
  globalThis.onmessage = (listener) => {
    if (typeof listener !== 'function') {
      throw new TypeError('onmessage listener must be a function')
    }
    handleMessage = listener
    return () => {
      if (handleMessage === listener) handleMessage = undefined
    }
  }

  globalThis.setTimeout = (func, delay = 0) => {
    if (typeof func !== 'function') throw new TypeError('setTimeout callback must be a function')
    if (typeof delay !== 'number') throw new TypeError('setTimeout delay must be a number')
    const id = Math.random().toString(36).slice(2)
    timeouts.set(id, func)
    hostObj.runTimeout(id, 'timeout', delay)
    return id
  }
  globalThis.setInterval = (func, delay = 0) => {
    if (typeof func !== 'function') throw new TypeError('setInterval callback must be a function')
    if (typeof delay !== 'number') throw new TypeError('setInterval delay must be a number')
    const id = Math.random().toString(36).slice(2)
    timeouts.set(id, func)
    hostObj.runTimeout(id, 'interval', delay)
    return id
  }
  globalThis.clearTimeout = (id) => {
    if (typeof id !== 'string' || !timeouts.has(id)) return
    timeouts.delete(id)
    hostObj.clearTimeout(id)
  }
  globalThis.clearInterval = globalThis.clearTimeout
})()`

// Guard third-party LX scripts that call lx.on(undefined, ...) or ignore rejections.
const LX_SAFETY_WRAPPER_CODE = `(() => {
  if (!globalThis.lx) return
  if (typeof globalThis.lx.on === 'function') {
    const origOn = globalThis.lx.on.bind(globalThis.lx)
    globalThis.lx.on = (eventName, handler) => {
      if (eventName == null) return Promise.resolve()
      return Promise.resolve().then(() => origOn(eventName, handler)).catch(() => {})
    }
  }
  if (typeof globalThis.lx.send === 'function') {
    const origSend = globalThis.lx.send.bind(globalThis.lx)
    globalThis.lx.send = (eventName, data) => {
      if (eventName == null) return Promise.resolve()
      return Promise.resolve().then(() => origSend(eventName, data)).catch(() => {})
    }
  }
})()`

export const createLXScriptSandbox = async (options: {
  scriptInfo: LXScriptInfo
  preloadCode: string
  scriptCode: string
  requestFn?: typeof rawRequest
  log?: { info: (...a: any[]) => void; warn: (...a: any[]) => void; error: (...a: any[]) => void }
  enabledSourceLogout?: boolean
}): Promise<SandboxInstance> => {
  const { scriptInfo, preloadCode, scriptCode, enabledSourceLogout = false } = options
  const req = options.requestFn ?? rawRequest
  const log = options.log ?? {
    info: () => {},
    warn: (...args: any[]) => console.warn('[sources]', ...args),
    error: (...args: any[]) => console.error('[sources]', ...args),
  }

  let sources: Record<string, string[]> | null = null
  let destroyed = false
  let resolveInit: ((value: Record<string, string[]> | null) => void) | null = null
  const initPromise = new Promise<Record<string, string[]> | null>((resolve) => {
    resolveInit = resolve
  })

  const timers = new Map<string, ['timeout' | 'interval', NodeJS.Timeout]>()
  const clearAllTimers = () => {
    for (const [type, handle] of timers.values()) {
      if (type === 'timeout') clearTimeout(handle)
      else clearInterval(handle)
    }
    timers.clear()
  }

  let contextObj: {
    onmessage: (message: string) => void
    tiggerTimeout: (id: string, type: 'timeout' | 'interval') => void
  } | null = null

  const msg2call = createMessage2Call<IsolateRemote>({
    exposeObj: {
      async request(opts: Record<string, any>) {
        const cloned = structuredClone(opts)
        const resp = await req(cloned.url, {
          method: cloned.method,
          json: cloned.json,
          binary: cloned.binary,
          maxRedirect: cloned.maxRedirect,
          needRaw: cloned.needRaw,
          query: cloned.query,
          form: cloned.form,
          headers: cloned.headers,
          timeout: cloned.timeout ?? 12_000,
          formdata: cloned.formdata,
          text: cloned.text,
          xml: cloned.xml,
          ssrfGuard: true,
        })
        return {
          body: resp.body,
          headers: resp.headers,
          raw: resp.raw,
          statusCode: resp.statusCode,
          history: resp.history,
        }
      },
      async inited(info: Record<string, string[]> | null, status: boolean, errorMessage?: string) {
        if (status === true || status == null) {
          sources = info && typeof info === 'object' ? info : null
        } else {
          log.warn(`[${scriptInfo.name}] init failed:`, errorMessage ?? 'unknown')
          sources = null
        }
        resolveInit?.(sources)
        resolveInit = null
      },
      async showUpdateAlert() {
        // Silenced: third-party script update alerts are never surfaced as UI popups.
      },
      async log(...args: any[]) {
        if (enabledSourceLogout) log.info(...args)
      },
      async error(...args: any[]) {
        if (enabledSourceLogout) log.error(...args)
      },
      async warn(...args: any[]) {
        if (enabledSourceLogout) log.warn(...args)
      },
      async debug() {},
    },
    sendMessage(data) {
      if (destroyed || !contextObj) return
      try {
        contextObj.onmessage(JSON.stringify(data))
      } catch {}
    },
    isSendErrorStack: false,
    timeout: 15_000,
  })

  const context = vm.createContext(
    {
      hostObj: {
        onmessage(message: string) {
          if (destroyed || typeof message !== 'string') return
          try {
            msg2call.message(JSON.parse(message))
          } catch {}
        },
        runTimeout(timerId: string, type: 'timeout' | 'interval', delay: number) {
          if (destroyed) return
          if (delay < 0) delay = 0
          else if (delay > 0x7fffffff) delay = 0x7fffffff
          if (timers.size >= MAX_TIMERS_PER_SANDBOX) {
            throw new Error(`Maximum number of timers (${MAX_TIMERS_PER_SANDBOX}) reached`)
          }
          if (type === 'timeout') {
            const handle = setTimeout(() => {
              timers.delete(timerId)
              if (destroyed || !contextObj) return
              try {
                contextObj.tiggerTimeout(timerId, 'timeout')
              } catch {}
            }, delay)
            timers.set(timerId, ['timeout', handle])
          } else {
            const handle = setInterval(() => {
              if (destroyed || !contextObj) return
              try {
                contextObj.tiggerTimeout(timerId, 'interval')
              } catch {}
            }, delay)
            timers.set(timerId, ['interval', handle])
          }
        },
        clearTimeout(timerId: string) {
          const entry = timers.get(timerId)
          if (!entry) return
          if (entry[0] === 'timeout') clearTimeout(entry[1])
          else clearInterval(entry[1])
          timers.delete(timerId)
        },
      },
    },
    {
      codeGeneration: {
        strings: false,
        wasm: false,
      },
      name: `lx-source-${scriptInfo.id}.js`,
    }
  )

  vm.runInContext(HOST_BOOTSTRAP_CODE, context, { timeout: VM_EXEC_TIMEOUT_MS })
  contextObj = context.contextObj as typeof contextObj
  vm.runInContext('delete globalThis.contextObj', context, { timeout: VM_EXEC_TIMEOUT_MS })

  vm.runInContext(preloadCode, context, { timeout: VM_EXEC_TIMEOUT_MS })
  await msg2call.remote.setEnabledSourceLogout(enabledSourceLogout)
  await msg2call.remote.setupEnv(scriptInfo, scriptCode)
  vm.runInContext(LX_SAFETY_WRAPPER_CODE, context, { timeout: VM_EXEC_TIMEOUT_MS })
  vm.runInContext(scriptCode, context, { timeout: VM_EXEC_TIMEOUT_MS })

  return {
    id: scriptInfo.id,
    info: scriptInfo,
    get sources() {
      return sources
    },
    async waitForInit(timeoutMs = 5_000) {
      if (sources !== null || !resolveInit) return sources
      return Promise.race([
        initPromise,
        new Promise<Record<string, string[]> | null>((resolve) => {
          const t = setTimeout(() => resolve(sources), timeoutMs)
          t.unref?.()
        }),
      ])
    },
    async getMusicUrl(lxMusicInfo: unknown, quality: string) {
      if (destroyed) throw new Error(`Script sandbox destroyed: ${scriptInfo.id}`)
      return msg2call.remote.getMusicUrl(lxMusicInfo, quality)
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      resolveInit?.(null)
      resolveInit = null
      clearAllTimers()
      contextObj = null
      try {
        msg2call.destroy()
      } catch {}
    },
  }
}
