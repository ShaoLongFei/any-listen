// 可调用的主窗口方法

declare namespace Koda {
  namespace IPCWinLyricActions {
    type IPCWinLyricActions = WrapPromiseRecord<{
      ping: () => void
      /** 设置更新 */
      settingChanged: (keys: Array<keyof AppSetting>, setting: Partial<AppSetting>) => void
      /** 主题更新 */
      themeChanged: (theme: ThemeSetting) => void

      playerEvent: (event: IPCPlayer.PlayerEvent) => void
      /** 原子化歌词窗口快照推送 */
      onLyricWindowSnapshot?: (snapshot: DesktopLyric.LyricWindowSnapshot) => void
    }>
  }
}
