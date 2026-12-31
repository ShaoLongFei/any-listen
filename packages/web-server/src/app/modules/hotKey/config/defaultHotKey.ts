import type { VIEW_MAIN_COMMANDS, MAIN_COMMANDS } from '@koda/common/command'

type LocalCommands = (typeof VIEW_MAIN_COMMANDS)[number] | (typeof MAIN_COMMANDS)[number]
const local: Koda.HotKey.HotKeyConfig = {
  enable: true,
  keys: {
    'mod+f5': 'playToggle',
    'mod+arrowleft': 'previous',
    'mod+arrowright': 'next',
    f1: 'focusSearchInput',
  } satisfies Record<string, LocalCommands>,
}

const global: Koda.HotKey.HotKeyConfig = {
  enable: false,
  keys: {} satisfies Record<string, LocalCommands>,
}

export default {
  local,
  global,
}
