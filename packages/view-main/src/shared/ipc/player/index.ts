import { ipc } from '../ipc'

export const getPlayInfo = async () => {
  return ipc.getPlayInfo()
}
export const sendPlayerEvent = async (event: Koda.IPCPlayer.PlayerEvent) => {
  return ipc.playerEvent(event)
}

export const sendPlayListAction = async (action: Koda.IPCPlayer.PlayListAction) => {
  return ipc.playListAction(action)
}
export const sendPlayHistoryListAction = async (action: Koda.IPCPlayer.PlayHistoryListAction) => {
  return ipc.playHistoryListAction(action)
}

export const recordPlayStat: Koda.IPC.ServerIPC['recordPlayStat'] = async (data) => {
  return ipc.recordPlayStat(data)
}

export const getMonthlyReport: Koda.IPC.ServerIPC['getMonthlyReport'] = async (month) => {
  return ipc.getMonthlyReport(month)
}

export const roamStart: Koda.IPC.ServerIPC['roamStart'] = async (req) => {
  return ipc.roamStart(req)
}

export const roamNextBatch: Koda.IPC.ServerIPC['roamNextBatch'] = async (req) => {
  return ipc.roamNextBatch(req)
}

export const roamFeedback: Koda.IPC.ServerIPC['roamFeedback'] = async (req) => {
  return ipc.roamFeedback(req)
}

export const roamGetProfile: Koda.IPC.ServerIPC['roamGetProfile'] = async () => {
  return ipc.roamGetProfile()
}
