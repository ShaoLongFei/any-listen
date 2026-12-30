import { commandEvent as defaultCommandEvent } from '@any-listen/app/modules/command/event'
import { hotKeyEvent as defaultHotKeyEvent } from '@any-listen/app/modules/hotkey'
import { MAIN_ALL_COMMANDS, VIEW_MAIN_ALL_COMMANDS } from '@any-listen/common/command'

export interface CommandHotKeySource {
  getHotKeyConfig: () => unknown
}

export interface CommandModuleDeps {
  commandEvent?: Pick<typeof defaultCommandEvent, 'mainCommand' | 'viewMainCommand' | 'extensionCommand'>
  hotKeyEvent?: Pick<typeof defaultHotKeyEvent, 'on' | 'off'>
}

const resolveGlobalCommand = (config: unknown, key: string): string | undefined => {
  return (config as Partial<AnyListen.HotKey.HotKeyConfigAll> | undefined)?.global?.keys?.[key]
}

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> => {
  return value != null && typeof (value as PromiseLike<unknown>).then === 'function'
}

export const createCommandModule = (hotKey: CommandHotKeySource, deps: CommandModuleDeps = {}) => {
  const commandEvent = deps.commandEvent ?? defaultCommandEvent
  const hotKeyEvent = deps.hotKeyEvent ?? defaultHotKeyEvent

  const executeCommand = async (command: string, ...args: unknown[]) => {
    if (MAIN_ALL_COMMANDS.includes(command as (typeof MAIN_ALL_COMMANDS)[number])) {
      return commandEvent.mainCommand(command as (typeof MAIN_ALL_COMMANDS)[number], ...args)
    }
    if (VIEW_MAIN_ALL_COMMANDS.includes(command as (typeof VIEW_MAIN_ALL_COMMANDS)[number])) {
      return commandEvent.viewMainCommand(command, ...args)
    }
    return commandEvent.extensionCommand(command, args)
  }

  const initCommand = async (): Promise<() => void> => {
    const handleHotKeyDown = (key: string) => {
      const dispatch = (config: unknown) => {
        const command = resolveGlobalCommand(config, key)
        if (!command) return
        void Promise.resolve(executeCommand(command)).catch(() => {})
      }
      const maybeConfig = hotKey.getHotKeyConfig()
      if (isPromiseLike(maybeConfig)) {
        void Promise.resolve(maybeConfig).then(dispatch).catch(() => {})
      } else {
        dispatch(maybeConfig)
      }
    }

    hotKeyEvent.on('hot_key_down', handleHotKeyDown)
    return () => {
      hotKeyEvent.off('hot_key_down', handleHotKeyDown)
    }
  }

  return {
    initCommand,
    executeCommand,
  }
}
