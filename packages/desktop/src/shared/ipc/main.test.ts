import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import { createMessage2Call } from 'message2call'

import { createIpcMainBridge, type IpcMainLike } from './bridge'

interface FakeIpcEvent {
  senderId: string
}

const createFakeBus = () => {
  const emitter = new EventEmitter()
  const ipc: IpcMainLike<FakeIpcEvent> = {
    on(channel, listener) {
      emitter.on(channel, listener)
    },
    off(channel, listener) {
      emitter.off(channel, listener)
    },
  }
  return {
    ipc,
    emit(channel: string, event: FakeIpcEvent, data: unknown) {
      emitter.emit(channel, event, data)
    },
    listenerCount(channel: string) {
      return emitter.listenerCount(channel)
    },
  }
}

test('desktop createIpcMainBridge rejects malformed, prototype-polluting, and overly deep payloads via parseIpcMessagePayload', async () => {
  const bus = createFakeBus()
  const invalidReasons: string[] = []
  let handlerCalls = 0

  const bridge = createIpcMainBridge<Record<string, never>, FakeIpcEvent>(
    'test-invalid',
    {
      async ping() {
        handlerCalls++
        return 'pong'
      },
    },
    () => {},
    {
      ipc: bus.ipc,
      onInvalidPayload(reason) {
        invalidReasons.push(reason)
      },
    }
  )

  const event: FakeIpcEvent = { senderId: 'win-1' }

  // Non-array, empty array, invalid tag, prototype pollution key, excessive nesting depth
  bus.emit(bridge.channelName, event, null)
  bus.emit(bridge.channelName, event, { not: 'an array' })
  bus.emit(bridge.channelName, event, [])
  bus.emit(bridge.channelName, event, ['bad-tag', 'c0', ['ping'], [], []])
  bus.emit(bridge.channelName, event, [0, 'c1', ['__proto__'], [], []])
  bus.emit(bridge.channelName, event, [0, 'c2', ['constructor'], [], []])

  let deep: unknown = 'leaf'
  for (let i = 0; i < 40; i++) deep = { nested: deep }
  bus.emit(bridge.channelName, event, [0, 'c3', ['ping'], [deep], []])

  await new Promise((r) => setTimeout(r, 15))
  assert.equal(handlerCalls, 0)
  assert.equal(invalidReasons.length, 7)

  bridge.destroy()
  assert.equal(bus.listenerCount(bridge.channelName), 0)
})

test('desktop createIpcMainBridge isolates per-call event context via AsyncLocalStorage under concurrent dispatches', async () => {
  const bus = createFakeBus()
  const observedSenders: string[] = []
  const resolvers: Array<() => void> = []

  const replies: unknown[] = []
  const bridge = createIpcMainBridge<Record<string, never>, FakeIpcEvent>(
    'test-concurrent',
    {
      async slowEcho(event: FakeIpcEvent, label: string) {
        observedSenders.push(`${label}:start:${event.senderId}`)
        await new Promise<void>((resolve) => {
          resolvers.push(resolve)
        })
        return `${label}:${event.senderId}`
      },
    },
    (_channel, data) => {
      replies.push(data)
    },
    { ipc: bus.ipc }
  )

  // Build two independent client stubs sending valid message2call RPC frames into the same main bridge
  const makeClient = (senderId: string) => {
    const client = createMessage2Call<{ slowEcho: (label: string) => Promise<string> }>({
      exposeObj: {},
      sendMessage(data) {
        bus.emit(bridge.channelName, { senderId }, data)
      },
      timeout: 5_000,
    })
    return client
  }

  const clientA = makeClient('window-A')
  const clientB = makeClient('window-B')

  // Forward bridge replies to both clients (each ignores unknown call IDs)
  const flushReplies = () => {
    while (replies.length > 0) {
      const msg = replies.shift()
      clientA.message(msg)
      clientB.message(msg)
    }
  }

  const pA = clientA.remote.slowEcho('first')
  const pB = clientB.remote.slowEcho('second')

  assert.equal(resolvers.length, 2)
  assert.deepEqual(observedSenders, ['first:start:window-A', 'second:start:window-B'])

  // Resolve in reverse order to prove no shared closure clobbering
  resolvers[1]()
  resolvers[0]()
  await new Promise((r) => setTimeout(r, 10))
  flushReplies()

  assert.equal(await pA, 'first:window-A')
  assert.equal(await pB, 'second:window-B')

  clientA.destroy()
  clientB.destroy()
  bridge.destroy()
})
