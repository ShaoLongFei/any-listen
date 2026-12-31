import { extensionEvent } from './event'

export default {
  async extensionEvent(action) {
    extensionEvent.emit(action)
  },
} satisfies Partial<Koda.IPC.ClientIPC>
