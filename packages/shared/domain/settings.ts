import type { DownloadQuality } from './download'
import type { LoopMode } from './queue'
import type { AudioQuality } from './track'

export type HostKind = 'desktop' | 'web' | 'mobile'
export type OsPlatform = 'windows' | 'mac' | 'linux' | 'android' | 'ios'

export type SettingsSectionKey =
  | 'general'
  | 'playback'
  | 'audioEffects'
  | 'theme'
  | 'download'
  | 'desktop'
  | 'network'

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
