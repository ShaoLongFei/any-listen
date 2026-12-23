import { ipc } from '../ipc'

export const getPlayInfo = async () => {
  return ipc.getPlayInfo()
}
export const sendPlayerEvent = async (event: AnyListen.IPCPlayer.PlayerEvent) => {
  return ipc.playerEvent(event)
}

export const sendPlayListAction = async (action: AnyListen.IPCPlayer.PlayListAction) => {
  return ipc.playListAction(action)
}
export const sendPlayHistoryListAction = async (action: AnyListen.IPCPlayer.PlayHistoryListAction) => {
  return ipc.playHistoryListAction(action)
}

export const recordPlayStat: AnyListen.IPC.ServerIPC['recordPlayStat'] = async (data) => {
  return ipc.recordPlayStat(data)
}

export const getMonthlyReport: AnyListen.IPC.ServerIPC['getMonthlyReport'] = async (month) => {
  return ipc.getMonthlyReport(month)
}

export const roamStart: AnyListen.IPC.ServerIPC['roamStart'] = async (req) => {
  return ipc.roamStart(req)
}

export const roamNextBatch: AnyListen.IPC.ServerIPC['roamNextBatch'] = async (req) => {
  return ipc.roamNextBatch(req)
}

export const roamFeedback: AnyListen.IPC.ServerIPC['roamFeedback'] = async (req) => {
  return ipc.roamFeedback(req)
}

export const roamGetProfile: AnyListen.IPC.ServerIPC['roamGetProfile'] = async () => {
  return ipc.roamGetProfile()
}
