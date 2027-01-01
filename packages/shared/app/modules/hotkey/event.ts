import _Event, { type EventType } from '@koda/nodejs/Event'

export class Event extends _Event {
  emitEvent<K extends keyof EventMethods>(eventName: K, ...args: unknown[]) {
    this.emit(eventName, ...args)
  }

  hot_key_down(key: string) {
    this.emitEvent('hot_key_down', key)
  }

  config_updated(config: Koda.HotKey.Config) {
    this.emitEvent('config_updated', config)
  }

  enable_changed(config: Koda.HotKey.Enable) {
    this.emitEvent('enable_changed', config)
  }
}

type EventMethods = Omit<Event, keyof _Event | 'emitEvent'>

export const hotKeyEvent = new Event() as EventType<Event>
