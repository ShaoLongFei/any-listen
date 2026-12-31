export const hotKeyState: {
  config: Koda.HotKey.HotKeyConfigAll
  state: Koda.HotKey.HotKeyState
} = {
  config: {
    local: {
      enable: false,
      keys: {},
    },
    global: {
      enable: false,
      keys: {},
    },
  },
  state: new Map(),
}
