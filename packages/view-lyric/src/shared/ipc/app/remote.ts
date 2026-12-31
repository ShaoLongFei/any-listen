import { mouseLeaveEvent } from './event'

export default {
  async mouseLeave() {
    mouseLeaveEvent.emit()
  },
} satisfies Partial<Koda.IPC_Lyric.ClientIPC>
