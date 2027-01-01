import _Event, { type EventType2 } from '@koda/nodejs/Event'

export class Event extends _Event {
  emitEvent<K extends keyof EventMethods>(eventName: K, ...args: unknown[]) {
    this.emit(eventName, ...args)
  }

  localeChanged(locale: Koda.Locale) {
    this.emit('localeChanged', locale)
  }

  extensionEvent(action: Koda.IPCExtension.EventExtension) {
    this.emit('extensionEvent', action)
  }

  crash(message: string) {
    this.emitEvent('crash', message)
    this.extensionEvent({ action: 'crash', data: message })
  }

  error(message: string) {
    this.emitEvent('error', message)
    this.extensionEvent({ action: 'error', data: message })
  }

  loadListStart() {
    this.emitEvent('loadListStart')
    this.extensionEvent({ action: 'loadListStart' })
  }

  loadListEnd() {
    this.emitEvent('loadListEnd')
    this.extensionEvent({ action: 'loadListEnd' })
  }

  starting() {
    this.emitEvent('starting')
    this.extensionEvent({ action: 'starting' })
  }

  started() {
    this.emitEvent('started')
    this.extensionEvent({ action: 'started' })
  }

  loading(id: string) {
    this.emitEvent('loading', id)
    this.extensionEvent({ action: 'loading', data: id })
  }

  loadError(id: string, message: string) {
    this.emitEvent('loadError', id, message)
    this.extensionEvent({ action: 'loadError', data: { id, message } })
  }

  enabled(id: string, enabled: boolean) {
    this.emitEvent('enabled', id)
    this.extensionEvent({ action: 'enabled', data: { id, enabled } })
  }

  loaded(id: string, loadTimestamp: number) {
    this.emitEvent('loaded', id, loadTimestamp)
    this.extensionEvent({ action: 'loaded', data: { id, loadTimestamp } })
  }

  stopping(id: string) {
    this.emitEvent('stopping', id)
    this.extensionEvent({ action: 'stopping', data: id })
  }

  stopped(id: string) {
    this.emitEvent('stopped', id)
    this.extensionEvent({ action: 'stopped', data: id })
  }

  listChanged() {
    this.emitEvent('listChanged')
  }

  listAdd(extension: Koda.Extension.Extension) {
    this.emitEvent('listAdd', extension)
    this.extensionEvent({ action: 'listAdd', data: extension })
    this.listChanged()
  }

  listRemove(id: string) {
    this.emitEvent('listRemove', id)
    this.extensionEvent({ action: 'listRemove', data: id })
    this.listChanged()
  }

  listUpdate(extension: Koda.Extension.Extension) {
    this.emitEvent('listUpdate', extension)
    this.extensionEvent({ action: 'listUpdate', data: extension })
    this.listChanged()
  }

  listSet(extensions: Koda.Extension.Extension[]) {
    this.emitEvent('listSet', extensions)
    this.extensionEvent({ action: 'listSet', data: extensions })
    this.listChanged()
  }

  logOutput(info: Koda.Extension.LogInfo) {
    this.emitEvent('logOutput', info)
    this.extensionEvent({ action: 'logOutput', data: info })
  }

  resourceUpdated(list: Koda.Extension.ResourceList) {
    this.emitEvent('resourceUpdated', list)
    this.extensionEvent({ action: 'resourceUpdated', data: list })
  }

  extensionSettingUpdated(extId: string, keys: string[], setting: Record<string, any>) {
    this.emitEvent('extensionSettingUpdated', extId, keys, setting)
    this.extensionEvent({ action: 'extensionSettingUpdated', data: { id: extId, keys, setting } })
  }

  musicListAction(action: Koda.IPCList.ActionList) {
    this.emitEvent('musicListAction', action)
  }

  playerEvent(event: Koda.IPCPlayer.PlayerEvent) {
    this.emitEvent('playerEvent', event)
  }

  playListAction(action: Koda.IPCPlayer.PlayListAction) {
    this.emitEvent('playListAction', action)
  }

  playHistoryListAction(action: Koda.IPCPlayer.PlayHistoryListAction) {
    this.emitEvent('playHistoryListAction', action)
  }

  // clientConnected(id: string) {
  //   this.emitEvent('clientConnected', id)
  // }

  // clientDisconnected(id: string) {
  //   this.emitEvent('clientDisconnected', id)
  // }
  newVersionInfoUpdated(info: Record<string, string>) {
    this.emitEvent('newVersionInfoUpdated', info)
    this.extensionEvent({ action: 'newVersionInfoUpdated', data: info })
  }

  trustListUpdated(info: Koda.IPCExtension.OnlineTrustListResult['data']) {
    this.emitEvent('trustListUpdated', info)
  }
}

type EventMethods = Omit<Event, keyof _Event | 'emitEvent'>

export const extensionEvent = new Event() as EventType2<Event>
