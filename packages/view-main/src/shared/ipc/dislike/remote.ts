import { dislikeActionEvent } from './event'

export default {
  async dislikeAction(action) {
    dislikeActionEvent.emit(action)
  },
} satisfies Partial<Koda.IPC.ClientIPC>
