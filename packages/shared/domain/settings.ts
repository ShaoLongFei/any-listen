import { APP_SETTING_VERSION } from '@koda/common/defaultSetting'

import type { DownloadQuality } from './download'
import type { LoopMode } from './queue'
import type { AudioQuality } from './track'

export type HostKind = 'desktop' | 'web' | 'mobile'
export type OsPlatform = 'windows' | 'mac' | 'linux' | 'android' | 'ios'

export const SETTINGS_KV_NAMESPACE = 'settings' as const

export type SettingsSectionKey =
  | 'general'
  | 'playback'
  | 'audioEffects'
  | 'theme'
  | 'download'
  | 'desktop'
  | 'network'

export const ALL_SETTINGS_SECTIONS: readonly SettingsSectionKey[] = [
  'general',
  'playback',
  'audioEffects',
  'theme',
  'download',
  'desktop',
  'network',
] as const

export const WEB_WRITABLE_SETTINGS_SECTIONS: readonly SettingsSectionKey[] = [
  'general',
  'playback',
  'audioEffects',
  'theme',
  'download',
] as const

export type PlayBarProgressStyle =
  | 'mini'
  | 'full'
  | 'middle'
  | 'centerControl'
  | 'centerControlMiddle'
  | 'centerControlFull'

export type DownloadFileNameTemplate = '%name% - %singer%' | '%singer% - %name%' | '%name%'

export interface GeneralSettings {
  locale: string | null
  font: string
  fontSize: number
  isShowAnimation: boolean
  isAgreePact: boolean
  playBarProgressStyle: PlayBarProgressStyle
  showChangeLog: boolean
  enableDebug: boolean
  addMusicLocationType: 'top' | 'bottom'
  isShowActionBtn: boolean
  onlineResourceEnable: boolean
  tipSearchSource: string
  backupPath: string
}

export interface PlaybackLyricsSettings {
  showTranslation: boolean
  showRomaji: boolean
  swapTranslationAndRomaji: boolean
  wordSynced: boolean
  zoomActiveLine: boolean
  fontSize: number
  align: 'center' | 'left' | 'right'
  fontWeight: boolean
  delayScroll: boolean
  dynamicBackground: boolean
  coverStyle: 'cd' | 'square'
  showStatusBarLyric: boolean
  showTitleLyric: boolean
  showMediaSessionLyric: boolean
}

export interface SleepTimerSettings {
  waitTrackEnd: boolean
  durationSec: number | null
}

export interface PlaybackSettings {
  startupAutoPlay: boolean
  loopMode: LoopMode
  preferredQuality: AudioQuality
  volume: number
  muted: boolean
  playbackRate: number
  preservesPitch: boolean
  mediaDeviceId: string
  pauseOnMediaDeviceChanged: boolean
  savePlayTime: boolean
  audioVisualization: boolean
  audioPrefetch: boolean
  sourceRacing: boolean
  crossfadeSec: 0 | 2 | 4 | 6
  loudnessNormalization: boolean
  autoSkipOnError: boolean
  autoCleanPlayedList: boolean
  sleepTimer: SleepTimerSettings
  lyrics: PlaybackLyricsSettings
}

export interface EqBands {
  hz31: number
  hz62: number
  hz125: number
  hz250: number
  hz500: number
  hz1000: number
  hz2000: number
  hz4000: number
  hz8000: number
  hz16000: number
}

export interface AudioEffectsSettings {
  convolution: {
    fileName: string | null
    mainGain: number
    sendGain: number
  }
  eq: EqBands
  panner: {
    enable: boolean
    soundR: number
    speed: number
  }
  pitchShifter: {
    playbackRate: number
  }
  jamesdsp: {
    enable: boolean
    bassGainDb: number
    stereoLevel: number
    crossfeedMode: number
    reverbPreset: number
    tubeDriveDb: number
    postGainDb: number
  }
}

export interface ThemeSettings {
  activeId: string
  lightId: string
  darkId: string
}

export interface DownloadSettings {
  savePath: string
  fileNameTemplate: DownloadFileNameTemplate
  preferredQuality: DownloadQuality
}

export interface DesktopLyricStyleSettings {
  font: string
  fontSize: number
  opacity: number
  lyricUnplayColor: string
  lyricPlayedColor: string
  lyricShadowColor: string
  isFontWeightFont: boolean
  isFontWeightLine: boolean
  isFontWeightExtended: boolean
}

export interface DesktopSettings {
  windowSizeId: number
  startInFullscreen: boolean
  transparentWindow: boolean
  isShowTaskProgress: boolean
  tryAutoUpdate: boolean
  allowPreRelease: boolean
  tray: {
    enable: boolean
    themeId: number
  }
  desktopLyric: {
    enable: boolean
    isLock: boolean
    isAlwaysOnTop: boolean
    isAlwaysOnTopLoop: boolean
    isShowTaskbar: boolean
    fullscreenHide: boolean
    pauseHide: boolean
    isLockScreen: boolean
    isHoverHide: boolean
    mode: 'classic' | 'multiLine'
    classic: {
      x: number | null
      y: number | null
      widthByFontNum: number
      showExtendedLyrics: boolean
      align: 'top' | 'bottom'
      alignX: 'default' | 'left' | 'right'
      style: DesktopLyricStyleSettings
    }
    multiLine: {
      width: number
      height: number
      x: number | null
      y: number | null
      isDelayScroll: boolean
      scrollAlign: 'top' | 'center'
      direction: 'horizontal' | 'vertical'
      align: 'center' | 'left' | 'right'
      lineGap: number
      isZoomActiveLrc: boolean
      style: DesktopLyricStyleSettings
    }
  }
}

export interface NetworkSettings {
  proxy: {
    enable: boolean
    host: string
    port: number | null
  }
  proxyAllResources: boolean
  onlineExtensionHost: string
  ghMirrorHosts: string[]
}

export interface AppSettings {
  schemaVersion: 2
  general: GeneralSettings
  playback: PlaybackSettings
  audioEffects: AudioEffectsSettings
  theme: ThemeSettings
  download: DownloadSettings
  desktop?: DesktopSettings
  network?: NetworkSettings
}

export interface CreateDefaultSettingsOptions {
  readonly osPlatform?: OsPlatform
}

const DEFAULT_GH_MIRROR_HOSTS = [
  'https://ghproxy.net',
  'https://gh-proxy.com',
  'https://ghproxy.cn',
  'https://github.moeyy.xyz',
] as const

const createDefaultDesktopSettings = (osPlatform?: OsPlatform): DesktopSettings => ({
  windowSizeId: 3,
  startInFullscreen: false,
  transparentWindow: osPlatform === 'mac' ? false : true,
  isShowTaskProgress: true,
  tryAutoUpdate: false,
  allowPreRelease: false,
  tray: {
    enable: false,
    themeId: osPlatform === 'windows' ? -1 : osPlatform === 'mac' ? 0 : 1,
  },
  desktopLyric: {
    enable: false,
    isLock: false,
    isAlwaysOnTop: false,
    isAlwaysOnTopLoop: false,
    isShowTaskbar: false,
    fullscreenHide: true,
    pauseHide: true,
    isLockScreen: true,
    isHoverHide: false,
    mode: 'multiLine',
    classic: {
      x: null,
      y: null,
      widthByFontNum: 22,
      showExtendedLyrics: true,
      align: 'bottom',
      alignX: 'default',
      style: {
        font: '',
        fontSize: 30,
        opacity: 100,
        lyricUnplayColor: 'rgba(87, 143, 255, 1)',
        lyricPlayedColor: 'rgba(39, 249, 192, 1)',
        lyricShadowColor: 'rgba(0, 0, 0, 0.6)',
        isFontWeightFont: false,
        isFontWeightLine: false,
        isFontWeightExtended: false,
      },
    },
    multiLine: {
      width: 450,
      height: 300,
      x: null,
      y: null,
      isDelayScroll: false,
      scrollAlign: 'center',
      direction: 'horizontal',
      align: 'center',
      lineGap: 15,
      isZoomActiveLrc: true,
      style: {
        font: '',
        fontSize: 26,
        opacity: 100,
        lyricUnplayColor: 'rgba(255, 255, 255, 1)',
        lyricPlayedColor: 'rgba(113, 135, 255, 1)',
        lyricShadowColor: 'rgba(0, 0, 0, 0.6)',
        isFontWeightFont: true,
        isFontWeightLine: true,
        isFontWeightExtended: true,
      },
    },
  },
})

const createDefaultNetworkSettings = (): NetworkSettings => ({
  proxy: {
    enable: false,
    host: '',
    port: null,
  },
  proxyAllResources: true,
  onlineExtensionHost: '',
  ghMirrorHosts: [...DEFAULT_GH_MIRROR_HOSTS],
})

export const isWebWritableSettingsSection = (section: SettingsSectionKey): boolean =>
  WEB_WRITABLE_SETTINGS_SECTIONS.includes(section)

export const getPersistedSectionsForHost = (hostKind: HostKind): readonly SettingsSectionKey[] =>
  hostKind === 'desktop' ? ALL_SETTINGS_SECTIONS : WEB_WRITABLE_SETTINGS_SECTIONS

export const createDefaultSettings = (
  hostKind: HostKind,
  options: CreateDefaultSettingsOptions = {}
): AppSettings => {
  const osPlatform = options.osPlatform
  const settings: AppSettings = {
    schemaVersion: 2,
    general: {
      locale: null,
      font: '',
      fontSize: 16,
      isShowAnimation: true,
      isAgreePact: false,
      playBarProgressStyle: 'centerControl',
      showChangeLog: true,
      enableDebug: false,
      addMusicLocationType: 'top',
      isShowActionBtn: true,
      onlineResourceEnable: true,
      tipSearchSource: '',
      backupPath: '',
    },
    playback: {
      startupAutoPlay: false,
      loopMode: 'listLoop',
      preferredQuality: '128k',
      volume: 1,
      muted: false,
      playbackRate: 1,
      preservesPitch: true,
      mediaDeviceId: 'default',
      pauseOnMediaDeviceChanged: false,
      savePlayTime: true,
      audioVisualization: false,
      audioPrefetch: true,
      sourceRacing: true,
      crossfadeSec: 0,
      loudnessNormalization: true,
      autoSkipOnError: true,
      autoCleanPlayedList: false,
      sleepTimer: {
        waitTrackEnd: true,
        durationSec: null,
      },
      lyrics: {
        showTranslation: false,
        showRomaji: false,
        swapTranslationAndRomaji: false,
        wordSynced: hostKind === 'desktop' && osPlatform !== 'windows' ? false : true,
        zoomActiveLine: true,
        fontSize: 80,
        align: 'left',
        fontWeight: false,
        delayScroll: false,
        dynamicBackground: false,
        coverStyle: hostKind === 'desktop' && osPlatform === 'windows' ? 'square' : 'cd',
        showStatusBarLyric: false,
        showTitleLyric: false,
        showMediaSessionLyric: true,
      },
    },
    audioEffects: {
      convolution: {
        fileName: null,
        mainGain: 10,
        sendGain: 0,
      },
      eq: {
        hz31: 0,
        hz62: 0,
        hz125: 0,
        hz250: 0,
        hz500: 0,
        hz1000: 0,
        hz2000: 0,
        hz4000: 0,
        hz8000: 0,
        hz16000: 0,
      },
      panner: {
        enable: false,
        soundR: 5,
        speed: 50,
      },
      pitchShifter: {
        playbackRate: 1,
      },
      jamesdsp: {
        enable: false,
        bassGainDb: 0,
        stereoLevel: 0,
        crossfeedMode: -1,
        reverbPreset: -1,
        tubeDriveDb: 0,
        postGainDb: 0,
      },
    },
    theme: {
      activeId: 'koda_aurora_night',
      lightId: 'koda_aurora',
      darkId: 'koda_aurora_night',
    },
    download: {
      savePath: '',
      fileNameTemplate: '%name% - %singer%',
      preferredQuality: '320k',
    },
  }

  if (hostKind === 'desktop') {
    settings.desktop = createDefaultDesktopSettings(osPlatform)
    settings.network = createDefaultNetworkSettings()
  }

  return settings
}

// ---------------------------------------------------------------------------
// Strict Normalization & Flat <-> Layered Conversion
// ---------------------------------------------------------------------------

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

export const parseProxyPort = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 1 || value > 65535) return null
    return value
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!/^\d{1,5}$/.test(trimmed)) return null
    const parsed = Number.parseInt(trimmed, 10)
    return parsed >= 1 && parsed <= 65535 ? parsed : null
  }
  return null
}

export const parseSleepTimerDurationSec = (value: unknown): number | null => {
  if (value === null || value === undefined) return null
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? Math.round(value) : null
  }
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (/^\d+$/.test(trimmed)) {
    const n = Number.parseInt(trimmed, 10)
    return n > 0 ? n : null
  }
  const parts = trimmed.split(':').map((p) => Number.parseInt(p, 10))
  if (parts.length === 2 && parts.every((n) => Number.isFinite(n) && n >= 0)) {
    const total = parts[0] * 60 + parts[1]
    return total > 0 ? total : null
  }
  return null
}

export const formatSleepTimerDuration = (durationSec: number | null): string => {
  if (durationSec == null || !Number.isFinite(durationSec) || durationSec <= 0) return ''
  return String(Math.round(durationSec))
}

const parseGhMirrorHosts = (value: unknown, fallback: string[]): string[] => {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string').map((s) => s.trim()).filter(Boolean)
  }
  if (typeof value === 'string') {
    return value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
  }
  return [...fallback]
}

const PLAY_BAR_STYLES: ReadonlySet<string> = new Set([
  'mini',
  'full',
  'middle',
  'centerControl',
  'centerControlMiddle',
  'centerControlFull',
])
const LOOP_MODES: ReadonlySet<string> = new Set(['listLoop', 'random', 'list', 'singleLoop', 'none'])
const PLAY_QUALITIES: ReadonlySet<string> = new Set(['128k', '320k', 'flac', 'flac24bit'])
const DOWNLOAD_TEMPLATES: ReadonlySet<string> = new Set(['%name% - %singer%', '%singer% - %name%', '%name%'])
const CROSSFADE_VALUES: ReadonlySet<number> = new Set([0, 2, 4, 6])

const FLAT_KEY_TO_SECTION: Readonly<Record<keyof Koda.AppSetting, SettingsSectionKey | null>> = {
  version: null,

  'common.langId': 'general',
  'common.font': 'general',
  'common.fontSize': 'general',
  'common.isShowAnimation': 'general',
  'common.isAgreePact': 'general',
  'common.playBarProgressStyle': 'general',
  'common.showChangeLog': 'general',
  'common.enableDebug': 'general',
  'list.addMusicLocationType': 'general',
  'list.isShowActionBtn': 'general',
  'onlineResource.enable': 'general',
  'onlineResource.tipSearchSource': 'general',
  'backup.backupPath': 'general',

  'player.startupAutoPlay': 'playback',
  'player.togglePlayMethod': 'playback',
  'player.playQuality': 'playback',
  'player.volume': 'playback',
  'player.isMute': 'playback',
  'player.playbackRate': 'playback',
  'player.preservesPitch': 'playback',
  'player.mediaDeviceId': 'playback',
  'player.isMediaDeviceChangedPausePlay': 'playback',
  'player.isSavePlayTime': 'playback',
  'player.audioVisualization': 'playback',
  'player.audioPrefetch': 'playback',
  'player.sourceRacing': 'playback',
  'player.crossfadeSeconds': 'playback',
  'player.loudnessNormalization': 'playback',
  'player.autoSkipOnError': 'playback',
  'player.isAutoCleanPlayedList': 'playback',
  'player.waitPlayEndStop': 'playback',
  'player.waitPlayEndStopTime': 'playback',
  'player.isShowLyricTranslation': 'playback',
  'player.isShowLyricRoma': 'playback',
  'player.isSwapLyricTranslationAndRoma': 'playback',
  'player.isPlayAwlrc': 'playback',
  'playDetail.isZoomActiveLrc': 'playback',
  'playDetail.style.fontSize': 'playback',
  'playDetail.style.align': 'playback',
  'playDetail.style.fontWeight': 'playback',
  'playDetail.isDelayScroll': 'playback',
  'playDetail.isDynamicBackground': 'playback',
  'playDetail.coverStyle': 'playback',
  'player.isShowStatusBarLyric': 'playback',
  'player.isShowTitleLyric': 'playback',
  'player.isShowMediaSessionLyric': 'playback',

  'player.soundEffect.convolution.fileName': 'audioEffects',
  'player.soundEffect.convolution.mainGain': 'audioEffects',
  'player.soundEffect.convolution.sendGain': 'audioEffects',
  'player.soundEffect.biquadFilter.hz31': 'audioEffects',
  'player.soundEffect.biquadFilter.hz62': 'audioEffects',
  'player.soundEffect.biquadFilter.hz125': 'audioEffects',
  'player.soundEffect.biquadFilter.hz250': 'audioEffects',
  'player.soundEffect.biquadFilter.hz500': 'audioEffects',
  'player.soundEffect.biquadFilter.hz1000': 'audioEffects',
  'player.soundEffect.biquadFilter.hz2000': 'audioEffects',
  'player.soundEffect.biquadFilter.hz4000': 'audioEffects',
  'player.soundEffect.biquadFilter.hz8000': 'audioEffects',
  'player.soundEffect.biquadFilter.hz16000': 'audioEffects',
  'player.soundEffect.panner.enable': 'audioEffects',
  'player.soundEffect.panner.soundR': 'audioEffects',
  'player.soundEffect.panner.speed': 'audioEffects',
  'player.soundEffect.pitchShifter.playbackRate': 'audioEffects',
  'player.soundEffect.jamesdsp.enable': 'audioEffects',
  'player.soundEffect.jamesdsp.bassGainDb': 'audioEffects',
  'player.soundEffect.jamesdsp.stereoLevel': 'audioEffects',
  'player.soundEffect.jamesdsp.crossfeedMode': 'audioEffects',
  'player.soundEffect.jamesdsp.reverbPreset': 'audioEffects',
  'player.soundEffect.jamesdsp.tubeDriveDb': 'audioEffects',
  'player.soundEffect.jamesdsp.postGainDb': 'audioEffects',

  'theme.id': 'theme',
  'theme.lightId': 'theme',
  'theme.darkId': 'theme',

  'download.savePath': 'download',
  'download.fileName': 'download',

  'common.windowSizeId': 'desktop',
  'common.startInFullscreen': 'desktop',
  'common.transparentWindow': 'desktop',
  'player.isShowTaskProgress': 'desktop',
  'common.tryAutoUpdate': 'desktop',
  'common.allowPreRelease': 'desktop',
  'tray.enable': 'desktop',
  'tray.themeId': 'desktop',
  'desktopLyric.enable': 'desktop',
  'desktopLyric.isLock': 'desktop',
  'desktopLyric.isAlwaysOnTop': 'desktop',
  'desktopLyric.isAlwaysOnTopLoop': 'desktop',
  'desktopLyric.isShowTaskbar': 'desktop',
  'desktopLyric.fullscreenHide': 'desktop',
  'desktopLyric.pauseHide': 'desktop',
  'desktopLyric.isLockScreen': 'desktop',
  'desktopLyric.isHoverHide': 'desktop',
  'desktopLyric.mode': 'desktop',
  'desktopLyric.classic.x': 'desktop',
  'desktopLyric.classic.y': 'desktop',
  'desktopLyric.classic.widthByFontNum': 'desktop',
  'desktopLyric.classic.showExtendedLyrics': 'desktop',
  'desktopLyric.classic.style.font': 'desktop',
  'desktopLyric.classic.style.fontSize': 'desktop',
  'desktopLyric.classic.style.opacity': 'desktop',
  'desktopLyric.classic.style.align': 'desktop',
  'desktopLyric.classic.style.alignX': 'desktop',
  'desktopLyric.classic.style.lyricUnplayColor': 'desktop',
  'desktopLyric.classic.style.lyricPlayedColor': 'desktop',
  'desktopLyric.classic.style.lyricShadowColor': 'desktop',
  'desktopLyric.classic.style.isFontWeightFont': 'desktop',
  'desktopLyric.classic.style.isFontWeightLine': 'desktop',
  'desktopLyric.classic.style.isFontWeightExtended': 'desktop',
  'desktopLyric.multiLine.width': 'desktop',
  'desktopLyric.multiLine.height': 'desktop',
  'desktopLyric.multiLine.x': 'desktop',
  'desktopLyric.multiLine.y': 'desktop',
  'desktopLyric.multiLine.isDelayScroll': 'desktop',
  'desktopLyric.multiLine.scrollAlign': 'desktop',
  'desktopLyric.multiLine.direction': 'desktop',
  'desktopLyric.multiLine.style.align': 'desktop',
  'desktopLyric.multiLine.style.font': 'desktop',
  'desktopLyric.multiLine.style.fontSize': 'desktop',
  'desktopLyric.multiLine.style.lineGap': 'desktop',
  'desktopLyric.multiLine.style.lyricUnplayColor': 'desktop',
  'desktopLyric.multiLine.style.lyricPlayedColor': 'desktop',
  'desktopLyric.multiLine.style.lyricShadowColor': 'desktop',
  'desktopLyric.multiLine.style.opacity': 'desktop',
  'desktopLyric.multiLine.style.isZoomActiveLrc': 'desktop',
  'desktopLyric.multiLine.style.isFontWeightFont': 'desktop',
  'desktopLyric.multiLine.style.isFontWeightLine': 'desktop',
  'desktopLyric.multiLine.style.isFontWeightExtended': 'desktop',

  'network.proxy.enable': 'network',
  'network.proxy.host': 'network',
  'network.proxy.port': 'network',
  'network.proxyAllResources': 'network',
  'extension.onlineExtensionHost': 'network',
  'extension.ghMirrorHosts': 'network',
}

export const getSettingsSectionForFlatKey = (key: string): SettingsSectionKey | null => {
  if (!Object.prototype.hasOwnProperty.call(FLAT_KEY_TO_SECTION, key)) return null
  return FLAT_KEY_TO_SECTION[key as keyof Koda.AppSetting]
}

export const cloneAppSettings = (settings: AppSettings): AppSettings => structuredClone(settings)

const mergeDesktopLyricStyle = (
  base: DesktopLyricStyleSettings,
  raw: unknown
): DesktopLyricStyleSettings => {
  if (!isPlainRecord(raw)) return { ...base }
  return {
    font: typeof raw.font === 'string' ? raw.font : base.font,
    fontSize: isFiniteNumber(raw.fontSize) ? raw.fontSize : base.fontSize,
    opacity: isFiniteNumber(raw.opacity) ? raw.opacity : base.opacity,
    lyricUnplayColor: typeof raw.lyricUnplayColor === 'string' ? raw.lyricUnplayColor : base.lyricUnplayColor,
    lyricPlayedColor: typeof raw.lyricPlayedColor === 'string' ? raw.lyricPlayedColor : base.lyricPlayedColor,
    lyricShadowColor: typeof raw.lyricShadowColor === 'string' ? raw.lyricShadowColor : base.lyricShadowColor,
    isFontWeightFont: typeof raw.isFontWeightFont === 'boolean' ? raw.isFontWeightFont : base.isFontWeightFont,
    isFontWeightLine: typeof raw.isFontWeightLine === 'boolean' ? raw.isFontWeightLine : base.isFontWeightLine,
    isFontWeightExtended:
      typeof raw.isFontWeightExtended === 'boolean' ? raw.isFontWeightExtended : base.isFontWeightExtended,
  }
}

export const sanitizeSection = <K extends SettingsSectionKey>(
  section: K,
  raw: unknown,
  fallback: NonNullable<AppSettings[K]>
): NonNullable<AppSettings[K]> => {
  if (!isPlainRecord(raw)) return structuredClone(fallback)

  switch (section) {
    case 'general': {
      const base = fallback as GeneralSettings
      const next: GeneralSettings = {
        locale: raw.locale === null || typeof raw.locale === 'string' ? raw.locale : base.locale,
        font: typeof raw.font === 'string' ? raw.font : base.font,
        fontSize: isFiniteNumber(raw.fontSize) ? raw.fontSize : base.fontSize,
        isShowAnimation: typeof raw.isShowAnimation === 'boolean' ? raw.isShowAnimation : base.isShowAnimation,
        isAgreePact: typeof raw.isAgreePact === 'boolean' ? raw.isAgreePact : base.isAgreePact,
        playBarProgressStyle:
          typeof raw.playBarProgressStyle === 'string' && PLAY_BAR_STYLES.has(raw.playBarProgressStyle)
            ? (raw.playBarProgressStyle as PlayBarProgressStyle)
            : base.playBarProgressStyle,
        showChangeLog: typeof raw.showChangeLog === 'boolean' ? raw.showChangeLog : base.showChangeLog,
        enableDebug: typeof raw.enableDebug === 'boolean' ? raw.enableDebug : base.enableDebug,
        addMusicLocationType:
          raw.addMusicLocationType === 'top' || raw.addMusicLocationType === 'bottom'
            ? raw.addMusicLocationType
            : base.addMusicLocationType,
        isShowActionBtn: typeof raw.isShowActionBtn === 'boolean' ? raw.isShowActionBtn : base.isShowActionBtn,
        onlineResourceEnable:
          typeof raw.onlineResourceEnable === 'boolean' ? raw.onlineResourceEnable : base.onlineResourceEnable,
        tipSearchSource: typeof raw.tipSearchSource === 'string' ? raw.tipSearchSource : base.tipSearchSource,
        backupPath: typeof raw.backupPath === 'string' ? raw.backupPath : base.backupPath,
      }
      return next as unknown as NonNullable<AppSettings[K]>
    }
    case 'playback': {
      const base = fallback as PlaybackSettings
      const rawSleep = isPlainRecord(raw.sleepTimer) ? raw.sleepTimer : {}
      const rawLyrics = isPlainRecord(raw.lyrics) ? raw.lyrics : {}
      const next: PlaybackSettings = {
        startupAutoPlay: typeof raw.startupAutoPlay === 'boolean' ? raw.startupAutoPlay : base.startupAutoPlay,
        loopMode:
          typeof raw.loopMode === 'string' && LOOP_MODES.has(raw.loopMode)
            ? (raw.loopMode as LoopMode)
            : base.loopMode,
        preferredQuality:
          typeof raw.preferredQuality === 'string' && PLAY_QUALITIES.has(raw.preferredQuality)
            ? (raw.preferredQuality as AudioQuality)
            : base.preferredQuality,
        volume: isFiniteNumber(raw.volume) ? raw.volume : base.volume,
        muted: typeof raw.muted === 'boolean' ? raw.muted : base.muted,
        playbackRate: isFiniteNumber(raw.playbackRate) ? raw.playbackRate : base.playbackRate,
        preservesPitch: typeof raw.preservesPitch === 'boolean' ? raw.preservesPitch : base.preservesPitch,
        mediaDeviceId: typeof raw.mediaDeviceId === 'string' ? raw.mediaDeviceId : base.mediaDeviceId,
        pauseOnMediaDeviceChanged:
          typeof raw.pauseOnMediaDeviceChanged === 'boolean'
            ? raw.pauseOnMediaDeviceChanged
            : base.pauseOnMediaDeviceChanged,
        savePlayTime: typeof raw.savePlayTime === 'boolean' ? raw.savePlayTime : base.savePlayTime,
        audioVisualization:
          typeof raw.audioVisualization === 'boolean' ? raw.audioVisualization : base.audioVisualization,
        audioPrefetch: typeof raw.audioPrefetch === 'boolean' ? raw.audioPrefetch : base.audioPrefetch,
        sourceRacing: typeof raw.sourceRacing === 'boolean' ? raw.sourceRacing : base.sourceRacing,
        crossfadeSec:
          isFiniteNumber(raw.crossfadeSec) && CROSSFADE_VALUES.has(raw.crossfadeSec)
            ? (raw.crossfadeSec as 0 | 2 | 4 | 6)
            : base.crossfadeSec,
        loudnessNormalization:
          typeof raw.loudnessNormalization === 'boolean' ? raw.loudnessNormalization : base.loudnessNormalization,
        autoSkipOnError: typeof raw.autoSkipOnError === 'boolean' ? raw.autoSkipOnError : base.autoSkipOnError,
        autoCleanPlayedList:
          typeof raw.autoCleanPlayedList === 'boolean' ? raw.autoCleanPlayedList : base.autoCleanPlayedList,
        sleepTimer: {
          waitTrackEnd:
            typeof rawSleep.waitTrackEnd === 'boolean' ? rawSleep.waitTrackEnd : base.sleepTimer.waitTrackEnd,
          durationSec:
            rawSleep.durationSec === undefined
              ? base.sleepTimer.durationSec
              : parseSleepTimerDurationSec(rawSleep.durationSec),
        },
        lyrics: {
          showTranslation:
            typeof rawLyrics.showTranslation === 'boolean' ? rawLyrics.showTranslation : base.lyrics.showTranslation,
          showRomaji: typeof rawLyrics.showRomaji === 'boolean' ? rawLyrics.showRomaji : base.lyrics.showRomaji,
          swapTranslationAndRomaji:
            typeof rawLyrics.swapTranslationAndRomaji === 'boolean'
              ? rawLyrics.swapTranslationAndRomaji
              : base.lyrics.swapTranslationAndRomaji,
          wordSynced: typeof rawLyrics.wordSynced === 'boolean' ? rawLyrics.wordSynced : base.lyrics.wordSynced,
          zoomActiveLine:
            typeof rawLyrics.zoomActiveLine === 'boolean' ? rawLyrics.zoomActiveLine : base.lyrics.zoomActiveLine,
          fontSize: isFiniteNumber(rawLyrics.fontSize) ? rawLyrics.fontSize : base.lyrics.fontSize,
          align:
            rawLyrics.align === 'center' || rawLyrics.align === 'left' || rawLyrics.align === 'right'
              ? rawLyrics.align
              : base.lyrics.align,
          fontWeight: typeof rawLyrics.fontWeight === 'boolean' ? rawLyrics.fontWeight : base.lyrics.fontWeight,
          delayScroll: typeof rawLyrics.delayScroll === 'boolean' ? rawLyrics.delayScroll : base.lyrics.delayScroll,
          dynamicBackground:
            typeof rawLyrics.dynamicBackground === 'boolean'
              ? rawLyrics.dynamicBackground
              : base.lyrics.dynamicBackground,
          coverStyle:
            rawLyrics.coverStyle === 'cd' || rawLyrics.coverStyle === 'square'
              ? rawLyrics.coverStyle
              : base.lyrics.coverStyle,
          showStatusBarLyric:
            typeof rawLyrics.showStatusBarLyric === 'boolean'
              ? rawLyrics.showStatusBarLyric
              : base.lyrics.showStatusBarLyric,
          showTitleLyric:
            typeof rawLyrics.showTitleLyric === 'boolean' ? rawLyrics.showTitleLyric : base.lyrics.showTitleLyric,
          showMediaSessionLyric:
            typeof rawLyrics.showMediaSessionLyric === 'boolean'
              ? rawLyrics.showMediaSessionLyric
              : base.lyrics.showMediaSessionLyric,
        },
      }
      return next as unknown as NonNullable<AppSettings[K]>
    }
    case 'audioEffects': {
      const base = fallback as AudioEffectsSettings
      const conv = isPlainRecord(raw.convolution) ? raw.convolution : {}
      const eq = isPlainRecord(raw.eq) ? raw.eq : {}
      const panner = isPlainRecord(raw.panner) ? raw.panner : {}
      const pitch = isPlainRecord(raw.pitchShifter) ? raw.pitchShifter : {}
      const jdsp = isPlainRecord(raw.jamesdsp) ? raw.jamesdsp : {}
      const next: AudioEffectsSettings = {
        convolution: {
          fileName:
            conv.fileName === null || typeof conv.fileName === 'string'
              ? conv.fileName === ''
                ? null
                : conv.fileName
              : base.convolution.fileName,
          mainGain: isFiniteNumber(conv.mainGain) ? conv.mainGain : base.convolution.mainGain,
          sendGain: isFiniteNumber(conv.sendGain) ? conv.sendGain : base.convolution.sendGain,
        },
        eq: {
          hz31: isFiniteNumber(eq.hz31) ? eq.hz31 : base.eq.hz31,
          hz62: isFiniteNumber(eq.hz62) ? eq.hz62 : base.eq.hz62,
          hz125: isFiniteNumber(eq.hz125) ? eq.hz125 : base.eq.hz125,
          hz250: isFiniteNumber(eq.hz250) ? eq.hz250 : base.eq.hz250,
          hz500: isFiniteNumber(eq.hz500) ? eq.hz500 : base.eq.hz500,
          hz1000: isFiniteNumber(eq.hz1000) ? eq.hz1000 : base.eq.hz1000,
          hz2000: isFiniteNumber(eq.hz2000) ? eq.hz2000 : base.eq.hz2000,
          hz4000: isFiniteNumber(eq.hz4000) ? eq.hz4000 : base.eq.hz4000,
          hz8000: isFiniteNumber(eq.hz8000) ? eq.hz8000 : base.eq.hz8000,
          hz16000: isFiniteNumber(eq.hz16000) ? eq.hz16000 : base.eq.hz16000,
        },
        panner: {
          enable: typeof panner.enable === 'boolean' ? panner.enable : base.panner.enable,
          soundR: isFiniteNumber(panner.soundR) ? panner.soundR : base.panner.soundR,
          speed: isFiniteNumber(panner.speed) ? panner.speed : base.panner.speed,
        },
        pitchShifter: {
          playbackRate: isFiniteNumber(pitch.playbackRate) ? pitch.playbackRate : base.pitchShifter.playbackRate,
        },
        jamesdsp: {
          enable: typeof jdsp.enable === 'boolean' ? jdsp.enable : base.jamesdsp.enable,
          bassGainDb: isFiniteNumber(jdsp.bassGainDb) ? jdsp.bassGainDb : base.jamesdsp.bassGainDb,
          stereoLevel: isFiniteNumber(jdsp.stereoLevel) ? jdsp.stereoLevel : base.jamesdsp.stereoLevel,
          crossfeedMode: isFiniteNumber(jdsp.crossfeedMode) ? jdsp.crossfeedMode : base.jamesdsp.crossfeedMode,
          reverbPreset: isFiniteNumber(jdsp.reverbPreset) ? jdsp.reverbPreset : base.jamesdsp.reverbPreset,
          tubeDriveDb: isFiniteNumber(jdsp.tubeDriveDb) ? jdsp.tubeDriveDb : base.jamesdsp.tubeDriveDb,
          postGainDb: isFiniteNumber(jdsp.postGainDb) ? jdsp.postGainDb : base.jamesdsp.postGainDb,
        },
      }
      return next as unknown as NonNullable<AppSettings[K]>
    }
    case 'theme': {
      const base = fallback as ThemeSettings
      const next: ThemeSettings = {
        activeId: typeof raw.activeId === 'string' && raw.activeId ? raw.activeId : base.activeId,
        lightId: typeof raw.lightId === 'string' && raw.lightId ? raw.lightId : base.lightId,
        darkId: typeof raw.darkId === 'string' && raw.darkId ? raw.darkId : base.darkId,
      }
      return next as unknown as NonNullable<AppSettings[K]>
    }
    case 'download': {
      const base = fallback as DownloadSettings
      const next: DownloadSettings = {
        savePath: typeof raw.savePath === 'string' ? raw.savePath : base.savePath,
        fileNameTemplate:
          typeof raw.fileNameTemplate === 'string' && DOWNLOAD_TEMPLATES.has(raw.fileNameTemplate)
            ? (raw.fileNameTemplate as DownloadFileNameTemplate)
            : base.fileNameTemplate,
        preferredQuality:
          typeof raw.preferredQuality === 'string' && PLAY_QUALITIES.has(raw.preferredQuality)
            ? (raw.preferredQuality as DownloadQuality)
            : base.preferredQuality,
      }
      return next as unknown as NonNullable<AppSettings[K]>
    }
    case 'desktop': {
      const base = fallback as DesktopSettings
      const tray = isPlainRecord(raw.tray) ? raw.tray : {}
      const dl = isPlainRecord(raw.desktopLyric) ? raw.desktopLyric : {}
      const classic = isPlainRecord(dl.classic) ? dl.classic : {}
      const multi = isPlainRecord(dl.multiLine) ? dl.multiLine : {}
      const next: DesktopSettings = {
        windowSizeId: isFiniteNumber(raw.windowSizeId) ? raw.windowSizeId : base.windowSizeId,
        startInFullscreen:
          typeof raw.startInFullscreen === 'boolean' ? raw.startInFullscreen : base.startInFullscreen,
        transparentWindow:
          typeof raw.transparentWindow === 'boolean' ? raw.transparentWindow : base.transparentWindow,
        isShowTaskProgress:
          typeof raw.isShowTaskProgress === 'boolean' ? raw.isShowTaskProgress : base.isShowTaskProgress,
        tryAutoUpdate: typeof raw.tryAutoUpdate === 'boolean' ? raw.tryAutoUpdate : base.tryAutoUpdate,
        allowPreRelease: typeof raw.allowPreRelease === 'boolean' ? raw.allowPreRelease : base.allowPreRelease,
        tray: {
          enable: typeof tray.enable === 'boolean' ? tray.enable : base.tray.enable,
          themeId: isFiniteNumber(tray.themeId) ? tray.themeId : base.tray.themeId,
        },
        desktopLyric: {
          enable: typeof dl.enable === 'boolean' ? dl.enable : base.desktopLyric.enable,
          isLock: typeof dl.isLock === 'boolean' ? dl.isLock : base.desktopLyric.isLock,
          isAlwaysOnTop: typeof dl.isAlwaysOnTop === 'boolean' ? dl.isAlwaysOnTop : base.desktopLyric.isAlwaysOnTop,
          isAlwaysOnTopLoop:
            typeof dl.isAlwaysOnTopLoop === 'boolean' ? dl.isAlwaysOnTopLoop : base.desktopLyric.isAlwaysOnTopLoop,
          isShowTaskbar: typeof dl.isShowTaskbar === 'boolean' ? dl.isShowTaskbar : base.desktopLyric.isShowTaskbar,
          fullscreenHide:
            typeof dl.fullscreenHide === 'boolean' ? dl.fullscreenHide : base.desktopLyric.fullscreenHide,
          pauseHide: typeof dl.pauseHide === 'boolean' ? dl.pauseHide : base.desktopLyric.pauseHide,
          isLockScreen: typeof dl.isLockScreen === 'boolean' ? dl.isLockScreen : base.desktopLyric.isLockScreen,
          isHoverHide: typeof dl.isHoverHide === 'boolean' ? dl.isHoverHide : base.desktopLyric.isHoverHide,
          mode:
            dl.mode === 'classic' || dl.mode === 'multiLine' ? dl.mode : base.desktopLyric.mode,
          classic: {
            x: classic.x === null || isFiniteNumber(classic.x) ? classic.x : base.desktopLyric.classic.x,
            y: classic.y === null || isFiniteNumber(classic.y) ? classic.y : base.desktopLyric.classic.y,
            widthByFontNum: isFiniteNumber(classic.widthByFontNum)
              ? classic.widthByFontNum
              : base.desktopLyric.classic.widthByFontNum,
            showExtendedLyrics:
              typeof classic.showExtendedLyrics === 'boolean'
                ? classic.showExtendedLyrics
                : base.desktopLyric.classic.showExtendedLyrics,
            align:
              classic.align === 'top' || classic.align === 'bottom'
                ? classic.align
                : base.desktopLyric.classic.align,
            alignX:
              classic.alignX === 'default' || classic.alignX === 'left' || classic.alignX === 'right'
                ? classic.alignX
                : base.desktopLyric.classic.alignX,
            style: mergeDesktopLyricStyle(base.desktopLyric.classic.style, classic.style),
          },
          multiLine: {
            width: isFiniteNumber(multi.width) ? multi.width : base.desktopLyric.multiLine.width,
            height: isFiniteNumber(multi.height) ? multi.height : base.desktopLyric.multiLine.height,
            x: multi.x === null || isFiniteNumber(multi.x) ? multi.x : base.desktopLyric.multiLine.x,
            y: multi.y === null || isFiniteNumber(multi.y) ? multi.y : base.desktopLyric.multiLine.y,
            isDelayScroll:
              typeof multi.isDelayScroll === 'boolean'
                ? multi.isDelayScroll
                : base.desktopLyric.multiLine.isDelayScroll,
            scrollAlign:
              multi.scrollAlign === 'top' || multi.scrollAlign === 'center'
                ? multi.scrollAlign
                : base.desktopLyric.multiLine.scrollAlign,
            direction:
              multi.direction === 'horizontal' || multi.direction === 'vertical'
                ? multi.direction
                : base.desktopLyric.multiLine.direction,
            align:
              multi.align === 'center' || multi.align === 'left' || multi.align === 'right'
                ? multi.align
                : base.desktopLyric.multiLine.align,
            lineGap: isFiniteNumber(multi.lineGap) ? multi.lineGap : base.desktopLyric.multiLine.lineGap,
            isZoomActiveLrc:
              typeof multi.isZoomActiveLrc === 'boolean'
                ? multi.isZoomActiveLrc
                : base.desktopLyric.multiLine.isZoomActiveLrc,
            style: mergeDesktopLyricStyle(base.desktopLyric.multiLine.style, multi.style),
          },
        },
      }
      return next as unknown as NonNullable<AppSettings[K]>
    }
    case 'network': {
      const base = fallback as NetworkSettings
      const proxy = isPlainRecord(raw.proxy) ? raw.proxy : {}
      const next: NetworkSettings = {
        proxy: {
          enable: typeof proxy.enable === 'boolean' ? proxy.enable : base.proxy.enable,
          host: typeof proxy.host === 'string' ? proxy.host : base.proxy.host,
          port: proxy.port === undefined ? base.proxy.port : parseProxyPort(proxy.port),
        },
        proxyAllResources:
          typeof raw.proxyAllResources === 'boolean' ? raw.proxyAllResources : base.proxyAllResources,
        onlineExtensionHost:
          typeof raw.onlineExtensionHost === 'string' ? raw.onlineExtensionHost : base.onlineExtensionHost,
        ghMirrorHosts:
          raw.ghMirrorHosts === undefined
            ? [...base.ghMirrorHosts]
            : parseGhMirrorHosts(raw.ghMirrorHosts, base.ghMirrorHosts),
      }
      return next as unknown as NonNullable<AppSettings[K]>
    }
  }
}

export const layeredToFlatSettings = (
  settings: AppSettings,
  options: CreateDefaultSettingsOptions = {}
): Koda.AppSetting => {
  const desktop = settings.desktop ?? createDefaultDesktopSettings(options.osPlatform)
  const network = settings.network ?? createDefaultNetworkSettings()
  const { general, playback, audioEffects, theme, download } = settings

  return {
    version: APP_SETTING_VERSION,

    'common.windowSizeId': desktop.windowSizeId,
    'common.fontSize': general.fontSize,
    'common.startInFullscreen': desktop.startInFullscreen,
    'common.langId': general.locale as Koda.AppSetting['common.langId'],
    'common.font': general.font,
    'common.isShowAnimation': general.isShowAnimation,
    'common.isAgreePact': general.isAgreePact,
    'common.playBarProgressStyle': general.playBarProgressStyle,
    'common.transparentWindow': desktop.transparentWindow,
    'common.tryAutoUpdate': desktop.tryAutoUpdate,
    'common.allowPreRelease': desktop.allowPreRelease,
    'common.showChangeLog': general.showChangeLog,
    'common.enableDebug': general.enableDebug,

    'player.startupAutoPlay': playback.startupAutoPlay,
    'player.togglePlayMethod': playback.loopMode,
    'player.playQuality': (PLAY_QUALITIES.has(playback.preferredQuality)
      ? playback.preferredQuality
      : '128k') as Koda.AppSetting['player.playQuality'],
    'player.isShowTaskProgress': desktop.isShowTaskProgress,
    'player.volume': playback.volume,
    'player.isMute': playback.muted,
    'player.playbackRate': playback.playbackRate,
    'player.preservesPitch': playback.preservesPitch,
    'player.mediaDeviceId': playback.mediaDeviceId,
    'player.isMediaDeviceChangedPausePlay': playback.pauseOnMediaDeviceChanged,
    'player.isShowLyricTranslation': playback.lyrics.showTranslation,
    'player.isShowLyricRoma': playback.lyrics.showRomaji,
    'player.isSwapLyricTranslationAndRoma': playback.lyrics.swapTranslationAndRomaji,
    'player.isPlayAwlrc': playback.lyrics.wordSynced,
    'player.isSavePlayTime': playback.savePlayTime,
    'player.audioVisualization': playback.audioVisualization,
    'player.audioPrefetch': playback.audioPrefetch,
    'player.sourceRacing': playback.sourceRacing,
    'player.crossfadeSeconds': playback.crossfadeSec,
    'player.loudnessNormalization': playback.loudnessNormalization,
    'player.waitPlayEndStop': playback.sleepTimer.waitTrackEnd,
    'player.waitPlayEndStopTime': formatSleepTimerDuration(playback.sleepTimer.durationSec),
    'player.autoSkipOnError': playback.autoSkipOnError,
    'player.isAutoCleanPlayedList': playback.autoCleanPlayedList,
    'player.isShowStatusBarLyric': playback.lyrics.showStatusBarLyric,
    'player.isShowTitleLyric': playback.lyrics.showTitleLyric,
    'player.isShowMediaSessionLyric': playback.lyrics.showMediaSessionLyric,

    'player.soundEffect.convolution.fileName': audioEffects.convolution.fileName,
    'player.soundEffect.convolution.mainGain': audioEffects.convolution.mainGain,
    'player.soundEffect.convolution.sendGain': audioEffects.convolution.sendGain,
    'player.soundEffect.biquadFilter.hz31': audioEffects.eq.hz31,
    'player.soundEffect.biquadFilter.hz62': audioEffects.eq.hz62,
    'player.soundEffect.biquadFilter.hz125': audioEffects.eq.hz125,
    'player.soundEffect.biquadFilter.hz250': audioEffects.eq.hz250,
    'player.soundEffect.biquadFilter.hz500': audioEffects.eq.hz500,
    'player.soundEffect.biquadFilter.hz1000': audioEffects.eq.hz1000,
    'player.soundEffect.biquadFilter.hz2000': audioEffects.eq.hz2000,
    'player.soundEffect.biquadFilter.hz4000': audioEffects.eq.hz4000,
    'player.soundEffect.biquadFilter.hz8000': audioEffects.eq.hz8000,
    'player.soundEffect.biquadFilter.hz16000': audioEffects.eq.hz16000,
    'player.soundEffect.panner.enable': audioEffects.panner.enable,
    'player.soundEffect.panner.soundR': audioEffects.panner.soundR,
    'player.soundEffect.panner.speed': audioEffects.panner.speed,
    'player.soundEffect.pitchShifter.playbackRate': audioEffects.pitchShifter.playbackRate,
    'player.soundEffect.jamesdsp.enable': audioEffects.jamesdsp.enable,
    'player.soundEffect.jamesdsp.bassGainDb': audioEffects.jamesdsp.bassGainDb,
    'player.soundEffect.jamesdsp.stereoLevel': audioEffects.jamesdsp.stereoLevel,
    'player.soundEffect.jamesdsp.crossfeedMode': audioEffects.jamesdsp.crossfeedMode,
    'player.soundEffect.jamesdsp.reverbPreset': audioEffects.jamesdsp.reverbPreset,
    'player.soundEffect.jamesdsp.tubeDriveDb': audioEffects.jamesdsp.tubeDriveDb,
    'player.soundEffect.jamesdsp.postGainDb': audioEffects.jamesdsp.postGainDb,

    'playDetail.isZoomActiveLrc': playback.lyrics.zoomActiveLine,
    'playDetail.style.fontSize': playback.lyrics.fontSize,
    'playDetail.style.align': playback.lyrics.align,
    'playDetail.style.fontWeight': playback.lyrics.fontWeight,
    'playDetail.isDelayScroll': playback.lyrics.delayScroll,
    'playDetail.isDynamicBackground': playback.lyrics.dynamicBackground,
    'playDetail.coverStyle': playback.lyrics.coverStyle,

    'list.isShowActionBtn': general.isShowActionBtn,
    'list.addMusicLocationType': general.addMusicLocationType,

    'desktopLyric.enable': desktop.desktopLyric.enable,
    'desktopLyric.isLock': desktop.desktopLyric.isLock,
    'desktopLyric.isAlwaysOnTop': desktop.desktopLyric.isAlwaysOnTop,
    'desktopLyric.isAlwaysOnTopLoop': desktop.desktopLyric.isAlwaysOnTopLoop,
    'desktopLyric.isShowTaskbar': desktop.desktopLyric.isShowTaskbar,
    'desktopLyric.fullscreenHide': desktop.desktopLyric.fullscreenHide,
    'desktopLyric.pauseHide': desktop.desktopLyric.pauseHide,
    'desktopLyric.isLockScreen': desktop.desktopLyric.isLockScreen,
    'desktopLyric.isHoverHide': desktop.desktopLyric.isHoverHide,
    'desktopLyric.mode': desktop.desktopLyric.mode,

    'desktopLyric.classic.x': desktop.desktopLyric.classic.x,
    'desktopLyric.classic.y': desktop.desktopLyric.classic.y,
    'desktopLyric.classic.widthByFontNum': desktop.desktopLyric.classic.widthByFontNum,
    'desktopLyric.classic.showExtendedLyrics': desktop.desktopLyric.classic.showExtendedLyrics,
    'desktopLyric.classic.style.font': desktop.desktopLyric.classic.style.font,
    'desktopLyric.classic.style.fontSize': desktop.desktopLyric.classic.style.fontSize,
    'desktopLyric.classic.style.opacity': desktop.desktopLyric.classic.style.opacity,
    'desktopLyric.classic.style.align': desktop.desktopLyric.classic.align,
    'desktopLyric.classic.style.alignX': desktop.desktopLyric.classic.alignX,
    'desktopLyric.classic.style.lyricUnplayColor': desktop.desktopLyric.classic.style.lyricUnplayColor,
    'desktopLyric.classic.style.lyricPlayedColor': desktop.desktopLyric.classic.style.lyricPlayedColor,
    'desktopLyric.classic.style.lyricShadowColor': desktop.desktopLyric.classic.style.lyricShadowColor,
    'desktopLyric.classic.style.isFontWeightFont': desktop.desktopLyric.classic.style.isFontWeightFont,
    'desktopLyric.classic.style.isFontWeightLine': desktop.desktopLyric.classic.style.isFontWeightLine,
    'desktopLyric.classic.style.isFontWeightExtended': desktop.desktopLyric.classic.style.isFontWeightExtended,

    'desktopLyric.multiLine.width': desktop.desktopLyric.multiLine.width,
    'desktopLyric.multiLine.height': desktop.desktopLyric.multiLine.height,
    'desktopLyric.multiLine.x': desktop.desktopLyric.multiLine.x,
    'desktopLyric.multiLine.y': desktop.desktopLyric.multiLine.y,
    'desktopLyric.multiLine.isDelayScroll': desktop.desktopLyric.multiLine.isDelayScroll,
    'desktopLyric.multiLine.scrollAlign': desktop.desktopLyric.multiLine.scrollAlign,
    'desktopLyric.multiLine.direction': desktop.desktopLyric.multiLine.direction,
    'desktopLyric.multiLine.style.align': desktop.desktopLyric.multiLine.align,
    'desktopLyric.multiLine.style.font': desktop.desktopLyric.multiLine.style.font,
    'desktopLyric.multiLine.style.fontSize': desktop.desktopLyric.multiLine.style.fontSize,
    'desktopLyric.multiLine.style.lineGap': desktop.desktopLyric.multiLine.lineGap,
    'desktopLyric.multiLine.style.lyricUnplayColor': desktop.desktopLyric.multiLine.style.lyricUnplayColor,
    'desktopLyric.multiLine.style.lyricPlayedColor': desktop.desktopLyric.multiLine.style.lyricPlayedColor,
    'desktopLyric.multiLine.style.lyricShadowColor': desktop.desktopLyric.multiLine.style.lyricShadowColor,
    'desktopLyric.multiLine.style.opacity': desktop.desktopLyric.multiLine.style.opacity,
    'desktopLyric.multiLine.style.isZoomActiveLrc': desktop.desktopLyric.multiLine.isZoomActiveLrc,
    'desktopLyric.multiLine.style.isFontWeightFont': desktop.desktopLyric.multiLine.style.isFontWeightFont,
    'desktopLyric.multiLine.style.isFontWeightLine': desktop.desktopLyric.multiLine.style.isFontWeightLine,
    'desktopLyric.multiLine.style.isFontWeightExtended': desktop.desktopLyric.multiLine.style.isFontWeightExtended,

    'backup.backupPath': general.backupPath,

    'download.savePath': download.savePath,
    'download.fileName': download.fileNameTemplate,

    'onlineResource.enable': general.onlineResourceEnable,
    'onlineResource.tipSearchSource': general.tipSearchSource,

    'network.proxy.enable': network.proxy.enable,
    'network.proxy.host': network.proxy.host,
    'network.proxy.port': network.proxy.port,
    'network.proxyAllResources': network.proxyAllResources,

    'tray.enable': desktop.tray.enable,
    'tray.themeId': desktop.tray.themeId,

    'theme.id': theme.activeId,
    'theme.lightId': theme.lightId,
    'theme.darkId': theme.darkId,

    'extension.onlineExtensionHost': network.onlineExtensionHost,
    'extension.ghMirrorHosts': network.ghMirrorHosts.join('\n'),
  }
}

export interface ApplyFlatSettingsPatchOptions extends CreateDefaultSettingsOptions {
  readonly hostKind: HostKind
  readonly enforceWebWhitelist?: boolean
}

export interface ApplyFlatSettingsPatchResult {
  readonly settings: AppSettings
  readonly flat: Koda.AppSetting
  readonly changedSections: SettingsSectionKey[]
  readonly updatedKeys: Array<keyof Koda.AppSetting>
  readonly updatedFlat: Partial<Koda.AppSetting>
  readonly blockedKeys: Array<keyof Koda.AppSetting>
}

const assignFlatKeyToLayered = (
  target: AppSettings,
  key: keyof Koda.AppSetting,
  value: unknown,
  osPlatform?: OsPlatform
): boolean => {
  switch (key) {
    // general
    case 'common.langId':
      if (value === null || typeof value === 'string') {
        target.general.locale = value
        return true
      }
      return false
    case 'common.font':
      if (typeof value === 'string') {
        target.general.font = value
        return true
      }
      return false
    case 'common.fontSize':
      if (isFiniteNumber(value)) {
        target.general.fontSize = value
        return true
      }
      return false
    case 'common.isShowAnimation':
      if (typeof value === 'boolean') {
        target.general.isShowAnimation = value
        return true
      }
      return false
    case 'common.isAgreePact':
      if (typeof value === 'boolean') {
        target.general.isAgreePact = value
        return true
      }
      return false
    case 'common.playBarProgressStyle':
      if (typeof value === 'string' && PLAY_BAR_STYLES.has(value)) {
        target.general.playBarProgressStyle = value as PlayBarProgressStyle
        return true
      }
      return false
    case 'common.showChangeLog':
      if (typeof value === 'boolean') {
        target.general.showChangeLog = value
        return true
      }
      return false
    case 'common.enableDebug':
      if (typeof value === 'boolean') {
        target.general.enableDebug = value
        return true
      }
      return false
    case 'list.addMusicLocationType':
      if (value === 'top' || value === 'bottom') {
        target.general.addMusicLocationType = value
        return true
      }
      return false
    case 'list.isShowActionBtn':
      if (typeof value === 'boolean') {
        target.general.isShowActionBtn = value
        return true
      }
      return false
    case 'onlineResource.enable':
      if (typeof value === 'boolean') {
        target.general.onlineResourceEnable = value
        return true
      }
      return false
    case 'onlineResource.tipSearchSource':
      if (typeof value === 'string') {
        target.general.tipSearchSource = value
        return true
      }
      return false
    case 'backup.backupPath':
      if (typeof value === 'string') {
        target.general.backupPath = value
        return true
      }
      return false

    // playback
    case 'player.startupAutoPlay':
      if (typeof value === 'boolean') {
        target.playback.startupAutoPlay = value
        return true
      }
      return false
    case 'player.togglePlayMethod':
      if (typeof value === 'string' && LOOP_MODES.has(value)) {
        target.playback.loopMode = value as LoopMode
        return true
      }
      return false
    case 'player.playQuality':
      if (typeof value === 'string' && PLAY_QUALITIES.has(value)) {
        target.playback.preferredQuality = value as AudioQuality
        return true
      }
      return false
    case 'player.volume':
      if (isFiniteNumber(value)) {
        target.playback.volume = value
        return true
      }
      return false
    case 'player.isMute':
      if (typeof value === 'boolean') {
        target.playback.muted = value
        return true
      }
      return false
    case 'player.playbackRate':
      if (isFiniteNumber(value)) {
        target.playback.playbackRate = value
        return true
      }
      return false
    case 'player.preservesPitch':
      if (typeof value === 'boolean') {
        target.playback.preservesPitch = value
        return true
      }
      return false
    case 'player.mediaDeviceId':
      if (typeof value === 'string') {
        target.playback.mediaDeviceId = value
        return true
      }
      return false
    case 'player.isMediaDeviceChangedPausePlay':
      if (typeof value === 'boolean') {
        target.playback.pauseOnMediaDeviceChanged = value
        return true
      }
      return false
    case 'player.isSavePlayTime':
      if (typeof value === 'boolean') {
        target.playback.savePlayTime = value
        return true
      }
      return false
    case 'player.audioVisualization':
      if (typeof value === 'boolean') {
        target.playback.audioVisualization = value
        return true
      }
      return false
    case 'player.audioPrefetch':
      if (typeof value === 'boolean') {
        target.playback.audioPrefetch = value
        return true
      }
      return false
    case 'player.sourceRacing':
      if (typeof value === 'boolean') {
        target.playback.sourceRacing = value
        return true
      }
      return false
    case 'player.crossfadeSeconds':
      if (isFiniteNumber(value) && CROSSFADE_VALUES.has(value)) {
        target.playback.crossfadeSec = value as 0 | 2 | 4 | 6
        return true
      }
      return false
    case 'player.loudnessNormalization':
      if (typeof value === 'boolean') {
        target.playback.loudnessNormalization = value
        return true
      }
      return false
    case 'player.autoSkipOnError':
      if (typeof value === 'boolean') {
        target.playback.autoSkipOnError = value
        return true
      }
      return false
    case 'player.isAutoCleanPlayedList':
      if (typeof value === 'boolean') {
        target.playback.autoCleanPlayedList = value
        return true
      }
      return false
    case 'player.waitPlayEndStop':
      if (typeof value === 'boolean') {
        target.playback.sleepTimer.waitTrackEnd = value
        return true
      }
      return false
    case 'player.waitPlayEndStopTime':
      if (typeof value === 'string' || value === null || isFiniteNumber(value)) {
        target.playback.sleepTimer.durationSec = parseSleepTimerDurationSec(value)
        return true
      }
      return false
    case 'player.isShowLyricTranslation':
      if (typeof value === 'boolean') {
        target.playback.lyrics.showTranslation = value
        return true
      }
      return false
    case 'player.isShowLyricRoma':
      if (typeof value === 'boolean') {
        target.playback.lyrics.showRomaji = value
        return true
      }
      return false
    case 'player.isSwapLyricTranslationAndRoma':
      if (typeof value === 'boolean') {
        target.playback.lyrics.swapTranslationAndRomaji = value
        return true
      }
      return false
    case 'player.isPlayAwlrc':
      if (typeof value === 'boolean') {
        target.playback.lyrics.wordSynced = value
        return true
      }
      return false
    case 'playDetail.isZoomActiveLrc':
      if (typeof value === 'boolean') {
        target.playback.lyrics.zoomActiveLine = value
        return true
      }
      return false
    case 'playDetail.style.fontSize':
      if (isFiniteNumber(value)) {
        target.playback.lyrics.fontSize = value
        return true
      }
      return false
    case 'playDetail.style.align':
      if (value === 'center' || value === 'left' || value === 'right') {
        target.playback.lyrics.align = value
        return true
      }
      return false
    case 'playDetail.style.fontWeight':
      if (typeof value === 'boolean') {
        target.playback.lyrics.fontWeight = value
        return true
      }
      return false
    case 'playDetail.isDelayScroll':
      if (typeof value === 'boolean') {
        target.playback.lyrics.delayScroll = value
        return true
      }
      return false
    case 'playDetail.isDynamicBackground':
      if (typeof value === 'boolean') {
        target.playback.lyrics.dynamicBackground = value
        return true
      }
      return false
    case 'playDetail.coverStyle':
      if (value === 'cd' || value === 'square') {
        target.playback.lyrics.coverStyle = value
        return true
      }
      return false
    case 'player.isShowStatusBarLyric':
      if (typeof value === 'boolean') {
        target.playback.lyrics.showStatusBarLyric = value
        return true
      }
      return false
    case 'player.isShowTitleLyric':
      if (typeof value === 'boolean') {
        target.playback.lyrics.showTitleLyric = value
        return true
      }
      return false
    case 'player.isShowMediaSessionLyric':
      if (typeof value === 'boolean') {
        target.playback.lyrics.showMediaSessionLyric = value
        return true
      }
      return false

    // audioEffects
    case 'player.soundEffect.convolution.fileName':
      if (value === null || typeof value === 'string') {
        target.audioEffects.convolution.fileName = value === '' ? null : value
        return true
      }
      return false
    case 'player.soundEffect.convolution.mainGain':
      if (isFiniteNumber(value)) {
        target.audioEffects.convolution.mainGain = value
        return true
      }
      return false
    case 'player.soundEffect.convolution.sendGain':
      if (isFiniteNumber(value)) {
        target.audioEffects.convolution.sendGain = value
        return true
      }
      return false
    case 'player.soundEffect.biquadFilter.hz31':
    case 'player.soundEffect.biquadFilter.hz62':
    case 'player.soundEffect.biquadFilter.hz125':
    case 'player.soundEffect.biquadFilter.hz250':
    case 'player.soundEffect.biquadFilter.hz500':
    case 'player.soundEffect.biquadFilter.hz1000':
    case 'player.soundEffect.biquadFilter.hz2000':
    case 'player.soundEffect.biquadFilter.hz4000':
    case 'player.soundEffect.biquadFilter.hz8000':
    case 'player.soundEffect.biquadFilter.hz16000': {
      if (!isFiniteNumber(value)) return false
      const band = key.slice('player.soundEffect.biquadFilter.'.length) as keyof EqBands
      target.audioEffects.eq[band] = value
      return true
    }
    case 'player.soundEffect.panner.enable':
      if (typeof value === 'boolean') {
        target.audioEffects.panner.enable = value
        return true
      }
      return false
    case 'player.soundEffect.panner.soundR':
      if (isFiniteNumber(value)) {
        target.audioEffects.panner.soundR = value
        return true
      }
      return false
    case 'player.soundEffect.panner.speed':
      if (isFiniteNumber(value)) {
        target.audioEffects.panner.speed = value
        return true
      }
      return false
    case 'player.soundEffect.pitchShifter.playbackRate':
      if (isFiniteNumber(value)) {
        target.audioEffects.pitchShifter.playbackRate = value
        return true
      }
      return false
    case 'player.soundEffect.jamesdsp.enable':
      if (typeof value === 'boolean') {
        target.audioEffects.jamesdsp.enable = value
        return true
      }
      return false
    case 'player.soundEffect.jamesdsp.bassGainDb':
      if (isFiniteNumber(value)) {
        target.audioEffects.jamesdsp.bassGainDb = value
        return true
      }
      return false
    case 'player.soundEffect.jamesdsp.stereoLevel':
      if (isFiniteNumber(value)) {
        target.audioEffects.jamesdsp.stereoLevel = value
        return true
      }
      return false
    case 'player.soundEffect.jamesdsp.crossfeedMode':
      if (isFiniteNumber(value)) {
        target.audioEffects.jamesdsp.crossfeedMode = value
        return true
      }
      return false
    case 'player.soundEffect.jamesdsp.reverbPreset':
      if (isFiniteNumber(value)) {
        target.audioEffects.jamesdsp.reverbPreset = value
        return true
      }
      return false
    case 'player.soundEffect.jamesdsp.tubeDriveDb':
      if (isFiniteNumber(value)) {
        target.audioEffects.jamesdsp.tubeDriveDb = value
        return true
      }
      return false
    case 'player.soundEffect.jamesdsp.postGainDb':
      if (isFiniteNumber(value)) {
        target.audioEffects.jamesdsp.postGainDb = value
        return true
      }
      return false

    // theme
    case 'theme.id':
      if (typeof value === 'string') {
        target.theme.activeId = value
        return true
      }
      return false
    case 'theme.lightId':
      if (typeof value === 'string') {
        target.theme.lightId = value
        return true
      }
      return false
    case 'theme.darkId':
      if (typeof value === 'string') {
        target.theme.darkId = value
        return true
      }
      return false

    // download
    case 'download.savePath':
      if (typeof value === 'string') {
        target.download.savePath = value
        return true
      }
      return false
    case 'download.fileName':
      if (typeof value === 'string' && DOWNLOAD_TEMPLATES.has(value)) {
        target.download.fileNameTemplate = value as DownloadFileNameTemplate
        return true
      }
      return false

    // desktop
    case 'common.windowSizeId':
    case 'common.startInFullscreen':
    case 'common.transparentWindow':
    case 'player.isShowTaskProgress':
    case 'common.tryAutoUpdate':
    case 'common.allowPreRelease':
    case 'tray.enable':
    case 'tray.themeId':
    case 'desktopLyric.enable':
    case 'desktopLyric.isLock':
    case 'desktopLyric.isAlwaysOnTop':
    case 'desktopLyric.isAlwaysOnTopLoop':
    case 'desktopLyric.isShowTaskbar':
    case 'desktopLyric.fullscreenHide':
    case 'desktopLyric.pauseHide':
    case 'desktopLyric.isLockScreen':
    case 'desktopLyric.isHoverHide':
    case 'desktopLyric.mode':
    case 'desktopLyric.classic.x':
    case 'desktopLyric.classic.y':
    case 'desktopLyric.classic.widthByFontNum':
    case 'desktopLyric.classic.showExtendedLyrics':
    case 'desktopLyric.classic.style.font':
    case 'desktopLyric.classic.style.fontSize':
    case 'desktopLyric.classic.style.opacity':
    case 'desktopLyric.classic.style.align':
    case 'desktopLyric.classic.style.alignX':
    case 'desktopLyric.classic.style.lyricUnplayColor':
    case 'desktopLyric.classic.style.lyricPlayedColor':
    case 'desktopLyric.classic.style.lyricShadowColor':
    case 'desktopLyric.classic.style.isFontWeightFont':
    case 'desktopLyric.classic.style.isFontWeightLine':
    case 'desktopLyric.classic.style.isFontWeightExtended':
    case 'desktopLyric.multiLine.width':
    case 'desktopLyric.multiLine.height':
    case 'desktopLyric.multiLine.x':
    case 'desktopLyric.multiLine.y':
    case 'desktopLyric.multiLine.isDelayScroll':
    case 'desktopLyric.multiLine.scrollAlign':
    case 'desktopLyric.multiLine.direction':
    case 'desktopLyric.multiLine.style.align':
    case 'desktopLyric.multiLine.style.font':
    case 'desktopLyric.multiLine.style.fontSize':
    case 'desktopLyric.multiLine.style.lineGap':
    case 'desktopLyric.multiLine.style.lyricUnplayColor':
    case 'desktopLyric.multiLine.style.lyricPlayedColor':
    case 'desktopLyric.multiLine.style.lyricShadowColor':
    case 'desktopLyric.multiLine.style.opacity':
    case 'desktopLyric.multiLine.style.isZoomActiveLrc':
    case 'desktopLyric.multiLine.style.isFontWeightFont':
    case 'desktopLyric.multiLine.style.isFontWeightLine':
    case 'desktopLyric.multiLine.style.isFontWeightExtended': {
      target.desktop ??= createDefaultDesktopSettings(osPlatform)
      return assignDesktopFlatKey(target.desktop, key, value)
    }

    // network
    case 'network.proxy.enable':
    case 'network.proxy.host':
    case 'network.proxy.port':
    case 'network.proxyAllResources':
    case 'extension.onlineExtensionHost':
    case 'extension.ghMirrorHosts': {
      target.network ??= createDefaultNetworkSettings()
      return assignNetworkFlatKey(target.network, key, value)
    }

    case 'version':
      return false
  }
}

const assignDesktopFlatKey = (
  desktop: DesktopSettings,
  key: keyof Koda.AppSetting,
  value: unknown
): boolean => {
  switch (key) {
    case 'common.windowSizeId':
      if (!isFiniteNumber(value)) return false
      desktop.windowSizeId = value
      return true
    case 'common.startInFullscreen':
      if (typeof value !== 'boolean') return false
      desktop.startInFullscreen = value
      return true
    case 'common.transparentWindow':
      if (typeof value !== 'boolean') return false
      desktop.transparentWindow = value
      return true
    case 'player.isShowTaskProgress':
      if (typeof value !== 'boolean') return false
      desktop.isShowTaskProgress = value
      return true
    case 'common.tryAutoUpdate':
      if (typeof value !== 'boolean') return false
      desktop.tryAutoUpdate = value
      return true
    case 'common.allowPreRelease':
      if (typeof value !== 'boolean') return false
      desktop.allowPreRelease = value
      return true
    case 'tray.enable':
      if (typeof value !== 'boolean') return false
      desktop.tray.enable = value
      return true
    case 'tray.themeId':
      if (!isFiniteNumber(value)) return false
      desktop.tray.themeId = value
      return true
    case 'desktopLyric.enable':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.enable = value
      return true
    case 'desktopLyric.isLock':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.isLock = value
      return true
    case 'desktopLyric.isAlwaysOnTop':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.isAlwaysOnTop = value
      return true
    case 'desktopLyric.isAlwaysOnTopLoop':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.isAlwaysOnTopLoop = value
      return true
    case 'desktopLyric.isShowTaskbar':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.isShowTaskbar = value
      return true
    case 'desktopLyric.fullscreenHide':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.fullscreenHide = value
      return true
    case 'desktopLyric.pauseHide':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.pauseHide = value
      return true
    case 'desktopLyric.isLockScreen':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.isLockScreen = value
      return true
    case 'desktopLyric.isHoverHide':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.isHoverHide = value
      return true
    case 'desktopLyric.mode':
      if (value !== 'classic' && value !== 'multiLine') return false
      desktop.desktopLyric.mode = value
      return true
    case 'desktopLyric.classic.x':
      if (value !== null && !isFiniteNumber(value)) return false
      desktop.desktopLyric.classic.x = value
      return true
    case 'desktopLyric.classic.y':
      if (value !== null && !isFiniteNumber(value)) return false
      desktop.desktopLyric.classic.y = value
      return true
    case 'desktopLyric.classic.widthByFontNum':
      if (!isFiniteNumber(value)) return false
      desktop.desktopLyric.classic.widthByFontNum = value
      return true
    case 'desktopLyric.classic.showExtendedLyrics':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.classic.showExtendedLyrics = value
      return true
    case 'desktopLyric.classic.style.align':
      if (value !== 'top' && value !== 'bottom') return false
      desktop.desktopLyric.classic.align = value
      return true
    case 'desktopLyric.classic.style.alignX':
      if (value !== 'default' && value !== 'left' && value !== 'right') return false
      desktop.desktopLyric.classic.alignX = value
      return true
    case 'desktopLyric.classic.style.font':
      if (typeof value !== 'string') return false
      desktop.desktopLyric.classic.style.font = value
      return true
    case 'desktopLyric.classic.style.fontSize':
      if (!isFiniteNumber(value)) return false
      desktop.desktopLyric.classic.style.fontSize = value
      return true
    case 'desktopLyric.classic.style.opacity':
      if (!isFiniteNumber(value)) return false
      desktop.desktopLyric.classic.style.opacity = value
      return true
    case 'desktopLyric.classic.style.lyricUnplayColor':
      if (typeof value !== 'string') return false
      desktop.desktopLyric.classic.style.lyricUnplayColor = value
      return true
    case 'desktopLyric.classic.style.lyricPlayedColor':
      if (typeof value !== 'string') return false
      desktop.desktopLyric.classic.style.lyricPlayedColor = value
      return true
    case 'desktopLyric.classic.style.lyricShadowColor':
      if (typeof value !== 'string') return false
      desktop.desktopLyric.classic.style.lyricShadowColor = value
      return true
    case 'desktopLyric.classic.style.isFontWeightFont':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.classic.style.isFontWeightFont = value
      return true
    case 'desktopLyric.classic.style.isFontWeightLine':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.classic.style.isFontWeightLine = value
      return true
    case 'desktopLyric.classic.style.isFontWeightExtended':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.classic.style.isFontWeightExtended = value
      return true
    case 'desktopLyric.multiLine.width':
      if (!isFiniteNumber(value)) return false
      desktop.desktopLyric.multiLine.width = value
      return true
    case 'desktopLyric.multiLine.height':
      if (!isFiniteNumber(value)) return false
      desktop.desktopLyric.multiLine.height = value
      return true
    case 'desktopLyric.multiLine.x':
      if (value !== null && !isFiniteNumber(value)) return false
      desktop.desktopLyric.multiLine.x = value
      return true
    case 'desktopLyric.multiLine.y':
      if (value !== null && !isFiniteNumber(value)) return false
      desktop.desktopLyric.multiLine.y = value
      return true
    case 'desktopLyric.multiLine.isDelayScroll':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.multiLine.isDelayScroll = value
      return true
    case 'desktopLyric.multiLine.scrollAlign':
      if (value !== 'top' && value !== 'center') return false
      desktop.desktopLyric.multiLine.scrollAlign = value
      return true
    case 'desktopLyric.multiLine.direction':
      if (value !== 'horizontal' && value !== 'vertical') return false
      desktop.desktopLyric.multiLine.direction = value
      return true
    case 'desktopLyric.multiLine.style.align':
      if (value !== 'center' && value !== 'left' && value !== 'right') return false
      desktop.desktopLyric.multiLine.align = value
      return true
    case 'desktopLyric.multiLine.style.font':
      if (typeof value !== 'string') return false
      desktop.desktopLyric.multiLine.style.font = value
      return true
    case 'desktopLyric.multiLine.style.fontSize':
      if (!isFiniteNumber(value)) return false
      desktop.desktopLyric.multiLine.style.fontSize = value
      return true
    case 'desktopLyric.multiLine.style.lineGap':
      if (!isFiniteNumber(value)) return false
      desktop.desktopLyric.multiLine.lineGap = value
      return true
    case 'desktopLyric.multiLine.style.lyricUnplayColor':
      if (typeof value !== 'string') return false
      desktop.desktopLyric.multiLine.style.lyricUnplayColor = value
      return true
    case 'desktopLyric.multiLine.style.lyricPlayedColor':
      if (typeof value !== 'string') return false
      desktop.desktopLyric.multiLine.style.lyricPlayedColor = value
      return true
    case 'desktopLyric.multiLine.style.lyricShadowColor':
      if (typeof value !== 'string') return false
      desktop.desktopLyric.multiLine.style.lyricShadowColor = value
      return true
    case 'desktopLyric.multiLine.style.opacity':
      if (!isFiniteNumber(value)) return false
      desktop.desktopLyric.multiLine.style.opacity = value
      return true
    case 'desktopLyric.multiLine.style.isZoomActiveLrc':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.multiLine.isZoomActiveLrc = value
      return true
    case 'desktopLyric.multiLine.style.isFontWeightFont':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.multiLine.style.isFontWeightFont = value
      return true
    case 'desktopLyric.multiLine.style.isFontWeightLine':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.multiLine.style.isFontWeightLine = value
      return true
    case 'desktopLyric.multiLine.style.isFontWeightExtended':
      if (typeof value !== 'boolean') return false
      desktop.desktopLyric.multiLine.style.isFontWeightExtended = value
      return true
    default:
      return false
  }
}

const assignNetworkFlatKey = (
  network: NetworkSettings,
  key: keyof Koda.AppSetting,
  value: unknown
): boolean => {
  switch (key) {
    case 'network.proxy.enable':
      if (typeof value !== 'boolean') return false
      network.proxy.enable = value
      return true
    case 'network.proxy.host':
      if (typeof value !== 'string') return false
      network.proxy.host = value
      return true
    case 'network.proxy.port':
      if (value === null || value === '') {
        network.proxy.port = null
        return true
      }
      {
        const parsed = parseProxyPort(value)
        if (parsed === null) return false
        network.proxy.port = parsed
        return true
      }
    case 'network.proxyAllResources':
      if (typeof value !== 'boolean') return false
      network.proxyAllResources = value
      return true
    case 'extension.onlineExtensionHost':
      if (typeof value !== 'string') return false
      network.onlineExtensionHost = value
      return true
    case 'extension.ghMirrorHosts':
      if (typeof value === 'string' || Array.isArray(value)) {
        network.ghMirrorHosts = parseGhMirrorHosts(value, network.ghMirrorHosts)
        return true
      }
      return false
    default:
      return false
  }
}

export const flatToLayeredSettings = (
  flat: Partial<Koda.AppSetting>,
  hostKind: HostKind,
  options: CreateDefaultSettingsOptions = {}
): AppSettings => {
  const base = createDefaultSettings(hostKind, options)
  const result = applyFlatSettingsPatch(base, flat, {
    hostKind,
    osPlatform: options.osPlatform,
    enforceWebWhitelist: hostKind === 'web',
  })
  return result.settings
}

export const applyFlatSettingsPatch = (
  current: AppSettings,
  patch: Partial<Koda.AppSetting> | null | undefined,
  options: ApplyFlatSettingsPatchOptions
): ApplyFlatSettingsPatchResult => {
  const enforceWebWhitelist = options.enforceWebWhitelist ?? options.hostKind === 'web'
  const prevFlat = layeredToFlatSettings(current, options)
  const next = cloneAppSettings(current)
  const changedSectionSet = new Set<SettingsSectionKey>()
  const updatedKeys: Array<keyof Koda.AppSetting> = []
  const updatedFlat: Partial<Koda.AppSetting> = {}
  const blockedKeys: Array<keyof Koda.AppSetting> = []

  if (patch && isPlainRecord(patch)) {
    for (const rawKey of Object.keys(patch)) {
      const section = getSettingsSectionForFlatKey(rawKey)
      if (!section) continue
      const key = rawKey as keyof Koda.AppSetting

      if (enforceWebWhitelist && !isWebWritableSettingsSection(section)) {
        blockedKeys.push(key)
        continue
      }

      const rawValue = patch[key]
      if (rawValue === undefined) continue
      if (!assignFlatKeyToLayered(next, key, rawValue, options.osPlatform)) continue
      changedSectionSet.add(section)
    }
  }

  const nextFlat = layeredToFlatSettings(next, options)
  const actuallyChangedSections = new Set<SettingsSectionKey>()

  for (const key of Object.keys(nextFlat) as Array<keyof Koda.AppSetting>) {
    if (key === 'version') continue
    if (nextFlat[key] !== prevFlat[key]) {
      updatedKeys.push(key)
      ;(updatedFlat as Record<string, unknown>)[key] = nextFlat[key]
      const section = getSettingsSectionForFlatKey(key)
      if (section && changedSectionSet.has(section)) {
        actuallyChangedSections.add(section)
      }
    }
  }

  return {
    settings: next,
    flat: nextFlat,
    changedSections: [...actuallyChangedSections],
    updatedKeys,
    updatedFlat,
    blockedKeys,
  }
}

export const loadLayeredSettingsFromKv = (
  kv: Record<string, unknown>,
  hostKind: HostKind,
  options: CreateDefaultSettingsOptions = {}
): { settings: AppSettings; missingSections: SettingsSectionKey[] } => {
  const defaults = createDefaultSettings(hostKind, options)
  const sections = getPersistedSectionsForHost(hostKind)
  const missingSections: SettingsSectionKey[] = []

  for (const section of sections) {
    const rawSection = kv[section]
    if (!isPlainRecord(rawSection)) {
      missingSections.push(section)
      continue
    }
    const fallback = defaults[section]
    if (fallback !== undefined) {
      ;(defaults as unknown as Record<string, unknown>)[section] = sanitizeSection(section, rawSection, fallback)
    }
  }

  return {
    settings: defaults,
    missingSections,
  }
}

export const settingsToKvSections = (
  settings: AppSettings,
  hostKind: HostKind
): Partial<Record<SettingsSectionKey, unknown>> => {
  const out: Partial<Record<SettingsSectionKey, unknown>> = {}
  for (const section of getPersistedSectionsForHost(hostKind)) {
    const value = settings[section]
    if (value !== undefined) {
      out[section] = value
    }
  }
  return out
}
