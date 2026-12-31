import { windowSizeList } from '@any-listen/common/constants'
import type { Component } from 'svelte'

import { appEvent } from '@/modules/app/store/event'
import { appState } from '@/modules/app/store/state'
import { langList, type Message } from '@/plugins/i18n'

import About from './About.svelte'
import Font from './Font.svelte'
import SkinGallery from './SkinGallery.svelte'

export type SettingNavGroupId = 'personalize' | 'playback' | 'system'

export const SETTING_NAV_GROUPS: ReadonlyArray<{ id: SettingNavGroupId; name: keyof Message }> = [
  { id: 'personalize', name: 'settings.group.personalize' },
  { id: 'playback', name: 'settings.group.playback' },
  { id: 'system', name: 'settings.group.system' },
]

interface SettingBase<T = unknown> {
  field: keyof AnyListen.AppSetting
  name: keyof Message
  id?: string
  description?: keyof Message
  onChnaged?: (value: T) => void
  onUpdate?: (value: T) => void
}
export interface EnumItem {
  name: keyof Message
  disabled?: boolean
  value: string | number
}
interface SettingHr {
  type: 'hr'
  id?: string
  name: keyof Message
}
export interface SettingListComponentItem {
  name?: keyof Message
  id?: string
  description?: keyof Message
  /** Components that render their own full surface card/panel opt out of the outer row card wrapper. */
  standalone?: boolean
  type: 'component'
  component: () => Promise<{ default: Component }> | Component
}
interface SettingInput extends SettingBase<string> {
  type: 'input'
  textarea?: boolean
}
interface SettingBoolean extends SettingBase<boolean> {
  type: 'boolean'
}
interface SettingRadio extends SettingBase<EnumItem['value']> {
  type: 'radio'
  asyncEnum?: () => Promise<EnumItem[]>
  enum?: EnumItem[]
  enumUpdated?: (updated: (newEnum: EnumItem[]) => void) => undefined | (() => void)
}
interface SettingSelection extends SettingBase<EnumItem['value']> {
  type: 'selection'
  enum: EnumItem[]
}
export type SettingListCommonItem = SettingInput | SettingBoolean | SettingSelection | SettingRadio
export type SettingListItem = SettingListCommonItem | SettingListComponentItem | SettingHr

export interface SettingListSection {
  id: string
  group: SettingNavGroupId
  icon: string
  name: keyof Message
  description?: keyof Message
  list: Array<SettingListItem | null>
}
export const settings: SettingListSection[] = [
  {
    id: 'appearance',
    group: 'personalize',
    icon: 'image',
    name: 'settings.appearance',
    description: 'settings.desc.appearance',
    list: [
      {
        id: 'appearance.skins',
        type: 'component',
        standalone: true,
        component: () => SkinGallery,
      },
    ],
  },
  {
    id: 'basic',
    group: 'personalize',
    icon: 'gears',
    name: 'settings__basic',
    description: 'settings.desc.basic',
    list: [
      {
        field: 'common.langId',
        name: 'settings__basic_lang',
        type: 'radio',
        enum: langList.map((l) => ({ value: l.locale, name: l.name as keyof Message })),
      },
      {
        name: 'settings.basic.font',
        type: 'component',
        component: () => Font,
      },
      {
        field: 'common.isShowAnimation',
        name: 'settings__basic_animate',
        type: 'boolean',
      },
      import.meta.env.VITE_IS_DESKTOP
        ? {
            field: 'tray.enable',
            name: 'settings__basic_tray',
            type: 'boolean',
          }
        : null,
      import.meta.env.VITE_IS_DESKTOP
        ? {
            field: 'common.windowSizeId',
            name: 'settings__basic_window_size',
            type: 'radio',
            enum: windowSizeList.map((w) => ({
              value: w.id,
              name: `settings__basic_window_size_${w.name}` as keyof Message,
            })),
            enumUpdated: (updated) => {
              const handleUpdate = (isFullScreen: boolean) => {
                updated(
                  windowSizeList.map((w) => ({
                    value: w.id,
                    disabled: isFullScreen,
                    name: `settings__basic_window_size_${w.name}` as keyof Message,
                  }))
                )
              }
              if (appState.isFullscreen) handleUpdate(true)
              return appEvent.on('fullscreen', handleUpdate)
            },
          }
        : null,
    ],
  },
  {
    id: 'player',
    group: 'playback',
    icon: 'headphones',
    name: 'settings__player',
    description: 'settings.desc.player',
    list: [
      {
        type: 'hr',
        id: 'player.sec.audio',
        name: 'settings.section.playback_audio',
      },
      {
        field: 'player.playQuality',
        name: 'settings.player.music_quality',
        type: 'radio',
        enum: (
          ['128k', '320k', 'flac', 'flac24bit', 'dolby', 'master'] satisfies Array<
            Exclude<AnyListen.Music.Quality, 'wav' | '192k'>
          >
        ).map((l) => ({
          value: l,
          name: `settings.player.music_quality_${l}`,
        })),
      },
      {
        field: 'player.crossfadeSeconds',
        name: 'settings.player.crossfade',
        type: 'radio',
        enum: [
          { value: 0, name: 'settings.player.crossfade_off' },
          { value: 2, name: 'settings.player.crossfade_2s' },
          { value: 4, name: 'settings.player.crossfade_4s' },
          { value: 6, name: 'settings.player.crossfade_6s' },
        ] satisfies Array<{ value: AnyListen.AppSetting['player.crossfadeSeconds']; name: keyof Message }>,
      },
      {
        field: 'player.loudnessNormalization',
        name: 'settings.player.loudness_normalization',
        description: 'settings.player.loudness_normalization_desc',
        type: 'boolean',
      },
      {
        field: 'player.isSavePlayTime',
        name: 'settings__play_save_play_time',
        type: 'boolean',
      },
      import.meta.env.VITE_IS_DESKTOP
        ? {
            field: 'player.startupAutoPlay',
            name: 'settings__play_startup_auto_play',
            type: 'boolean',
          }
        : null,

      {
        type: 'hr',
        id: 'player.sec.lyrics',
        name: 'settings.section.playback_lyrics',
      },
      {
        field: 'player.isShowLyricTranslation',
        name: 'settings.player.lyric_transition',
        type: 'boolean',
      },
      {
        field: 'player.isShowLyricRoma',
        name: 'settings.player.lyric_roma',
        type: 'boolean',
      },
      {
        field: 'player.isSwapLyricTranslationAndRoma',
        name: 'settings.player.lyric_trans_roma_swap',
        type: 'boolean',
      },
      {
        field: 'player.isPlayAwlrc',
        name: 'settings.player.play_awlrc',
        type: 'boolean',
      },
      import.meta.env.VITE_IS_MAC
        ? {
            field: 'player.isShowStatusBarLyric',
            name: 'settings.player.status_bar_lyric',
            type: 'boolean',
          }
        : null,

      {
        type: 'hr',
        id: 'player.sec.device',
        name: 'settings.section.playback_device',
      },
      {
        name: 'settings.player.media_device',
        type: 'component',
        component: async () => import('./MediaDevice.svelte'),
      },
      {
        field: 'player.isMediaDeviceChangedPausePlay',
        name: 'settings.player.media_device_changed_pause_play',
        type: 'boolean',
      },
      {
        field: 'player.isShowTaskProgess',
        name: 'settings.player.show_task_progress',
        type: 'boolean',
      },
    ],
  },
  {
    id: 'playDetail',
    group: 'playback',
    icon: 'vinyl',
    name: 'settings.play_detail',
    description: 'settings.desc.playDetail',
    list: [
      {
        type: 'hr',
        id: 'playDetail.sec.cover',
        name: 'settings.section.play_detail_cover',
      },
      {
        field: 'playDetail.coverStyle',
        name: 'settings.play_detail.cover_style',
        type: 'radio',
        enum: [
          { value: 'cd', name: 'settings.play_detail.cover_style_cd' },
          { value: 'square', name: 'settings.play_detail.cover_style_square' },
        ] satisfies Array<{ value: AnyListen.AppSetting['playDetail.coverStyle']; name: keyof Message }>,
      },

      {
        type: 'hr',
        id: 'playDetail.sec.lyric',
        name: 'settings.section.play_detail_lyric',
      },
      {
        field: 'playDetail.style.align',
        name: 'settings.play_detail.style_align',
        type: 'radio',
        enum: [
          { value: 'left', name: 'settings.play_detail.style_align_left' },
          { value: 'center', name: 'settings.play_detail.style_align_center' },
          { value: 'right', name: 'settings.play_detail.style_align_right' },
        ] satisfies Array<{ value: AnyListen.AppSetting['playDetail.style.align']; name: keyof Message }>,
      },
      {
        field: 'playDetail.isDelayScroll',
        name: 'settings.play_detail.delay_scroll',
        type: 'boolean',
      },
      {
        field: 'playDetail.isZoomActiveLrc',
        name: 'settings.play_detail.zoom_active_lrc',
        type: 'boolean',
      },
      {
        field: 'playDetail.style.fontWeight',
        name: 'settings.play_detail.style_font_weight',
        type: 'boolean',
      },
    ],
  },
  {
    id: 'list',
    group: 'playback',
    icon: 'playlist',
    name: 'settings.list',
    description: 'settings.desc.list',
    // t('settings.list.is_show_action_btn_desc')
    list: [
      {
        field: 'list.isShowActionBtn',
        name: 'settings.list.is_show_action_btn',
        description: 'settings.list.is_show_action_btn_desc',
        type: 'boolean',
      },
      {
        field: 'list.addMusicLocationType',
        name: 'settings.list.add_music_location_type',
        type: 'radio',
        enum: [
          { value: 'top', name: 'settings.list.add_music_location_type_top' },
          { value: 'bottom', name: 'settings.list.add_music_location_type_bottom' },
        ] satisfies Array<{ value: AnyListen.AppSetting['list.addMusicLocationType']; name: keyof Message }>,
      },
    ],
  },
  {
    id: 'hotkey',
    group: 'playback',
    icon: 'setting-control',
    name: 'settings.hotkey',
    description: 'settings.desc.hotkey',
    // t('settings.hotkey')
    list: [
      {
        type: 'component',
        name: 'settings.hotkey.local',
        standalone: true,
        component: async () => import('./Hotkey/HotkeyLocal.svelte'),
      },
      import.meta.env.VITE_IS_DESKTOP
        ? {
            type: 'component',
            name: 'settings.hotkey.global',
            standalone: true,
            component: async () => import('./Hotkey/HotkeyGlobal.svelte'),
          }
        : null,
    ],
  },
  {
    id: 'other',
    group: 'system',
    icon: 'folder',
    name: 'settings.other',
    description: 'settings.desc.other',
    list: [
      {
        type: 'hr',
        id: 'other.sec.storage',
        name: 'settings.section.other_storage',
      },
      {
        name: 'settings.other.resource_cache',
        type: 'component',
        standalone: true,
        component: async () => import('./TrackCache.svelte'),
      },
      {
        name: 'settings.other.dislike_list',
        type: 'component',
        standalone: true,
        component: async () => import('./DislikedList.svelte'),
      },

      {
        type: 'hr',
        id: 'other.sec.advanced',
        name: 'settings.section.other_advanced',
      },
      // t('settings.common.enable_debug_desc')
      {
        field: 'common.enableDebug',
        name: 'settings.common.enable_debug',
        description: 'settings.common.enable_debug_desc',
        type: 'boolean',
      },
      (import.meta.env.VITE_IS_DESKTOP && import.meta.env.VITE_IS_MAC) || import.meta.env.VITE_IS_WEB
        ? null
        : {
            field: 'common.transparentWindow',
            name: 'settings.common.transparent_window',
            description: 'settings.common.transparent_window_desc',
            type: 'boolean',
          },
      // t('settings.tray.theme_id_auto')
      import.meta.env.VITE_IS_DESKTOP
        ? {
            field: 'tray.themeId',
            name: 'settings.tray.theme_id',
            type: 'radio',
            enum: [
              { value: 0, name: 'settings.tray.theme_id_light' },
              { value: 2, name: 'settings.tray.theme_id_dark' },
              { value: 1, name: 'settings.tray.theme_id_origin' },
              { value: -1, name: 'settings.tray.theme_id_auto' },
            ] satisfies Array<{ value: AnyListen.AppSetting['tray.themeId']; name: keyof Message }>,
          }
        : null,
    ],
  },
  {
    id: 'sourceHealth',
    group: 'system',
    icon: 'increase',
    name: 'settings.source_health',
    description: 'settings.desc.sourceHealth',
    list: [
      {
        type: 'hr',
        id: 'sourceHealth.sec.overview',
        name: 'settings.section.diag_overview',
      },
      {
        id: 'sourceHealth.diagnostics',
        name: 'settings.source_health',
        type: 'component',
        standalone: true,
        component: async () => import('./SourceHealthDiagnostics.svelte'),
      },
      {
        type: 'hr',
        id: 'sourceHealth.sec.playback',
        name: 'settings.section.diag_playback',
      },
      {
        type: 'component',
        name: 'settings.player.playback_diagnostics',
        standalone: true,
        component: async () => import('./PlaybackDiagnostics.svelte'),
      },
    ],
  },
  {
    id: 'about',
    group: 'system',
    icon: 'info',
    name: 'settings__about',
    description: 'settings.desc.about',
    list: [
      {
        name: 'settings__about',
        type: 'component',
        standalone: true,
        component: () => About,
      },
    ],
  },
]

if (import.meta.env.VITE_IS_DESKTOP) {
  settings.splice(5, 0, {
    id: 'desktopLyric',
    group: 'playback',
    icon: 'lrc_on',
    // t('settings.desktop_lyric.style_font_weight_extended')
    name: 'settings.desktop_lyric',
    description: 'settings.desc.desktopLyric',
    list: [
      {
        field: 'desktopLyric.enable',
        name: 'settings.desktop_lyric.enable',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.isLock',
        name: 'settings.desktop_lyric.lock',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.fullscreenHide',
        name: 'settings.desktop_lyric.fullscreen_hide',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.pauseHide',
        name: 'settings.desktop_lyric.pause_hide',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.isLockScreen',
        name: 'settings.desktop_lyric.lock_screen',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.isAlwaysOnTop',
        name: 'settings.desktop_lyric.always_on_top',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.isAlwaysOnTopLoop',
        name: 'settings.desktop_lyric.always_on_top_loop',
        description: 'settings.desktop_lyric.always_on_top_loop_tip',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.isHoverHide',
        name: 'settings.desktop_lyric.hover_hide',
        description: 'settings.desktop_lyric.hover_hide_tip',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.isShowTaskbar',
        name: 'settings.desktop_lyric.show_taskbar',
        description: 'settings.desktop_lyric.show_taskbar_tip',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.mode',
        id: 'desktopLyric.mode',
        name: 'settings.desktop_lyric.mode',
        type: 'radio',
        enum: [
          { value: 'classic', name: 'settings.desktop_lyric.classic_mode' },
          { value: 'multiLine', name: 'settings.desktop_lyric.multiLine_mode' },
        ] satisfies Array<{ value: AnyListen.AppSetting['desktopLyric.mode']; name: keyof Message }>,
      },

      {
        type: 'hr',
        name: 'settings.desktop_lyric.classic',
      },
      // t('settings.desktop_lyric.show_extended_lyrics')
      {
        field: 'desktopLyric.classic.showExtendedLyrics',
        id: 'desktopLyric.classic.showExtendedLyrics',
        name: 'settings.desktop_lyric.show_extended_lyrics',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.classic.style.isFontWeightFont',
        id: 'desktopLyric.classic.style.isFontWeightFont',
        name: 'settings.desktop_lyric.style_font_weight_font',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.classic.style.isFontWeightLine',
        id: 'desktopLyric.classic.style.isFontWeightLine',
        name: 'settings.desktop_lyric.style_font_weight_line',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.classic.style.isFontWeightExtended',
        id: 'desktopLyric.classic.style.isFontWeightExtended',
        name: 'settings.desktop_lyric.style_font_weight_extended',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.classic.style.align',
        id: 'desktopLyric.classic.style.align',
        name: 'settings.desktop_lyric.style_align',
        type: 'radio',
        enum: [
          { value: 'top', name: 'settings.desktop_lyric.style_align_top' },
          { value: 'bottom', name: 'settings.desktop_lyric.style_align_bottom' },
        ] satisfies Array<{ value: AnyListen.AppSetting['desktopLyric.classic.style.align']; name: keyof Message }>,
      },
      // t('settings.desktop_lyric.style_align_x_right')
      {
        field: 'desktopLyric.classic.style.alignX',
        id: 'desktopLyric.classic.style.alignX',
        name: 'settings.desktop_lyric.style_align_x',
        type: 'radio',
        enum: [
          { value: 'default', name: 'settings.desktop_lyric.style_align_x_default' },
          { value: 'left', name: 'settings.desktop_lyric.style_align_x_left' },
          { value: 'right', name: 'settings.desktop_lyric.style_align_x_right' },
        ] satisfies Array<{ value: AnyListen.AppSetting['desktopLyric.classic.style.alignX']; name: keyof Message }>,
      },
      {
        name: 'settings.desktop_lyric.font',
        id: 'desktopLyric.classic.style.font',
        type: 'component',
        component: async () => import('./DesktopLyricFontClassic.svelte'),
      },
      import.meta.env.VITE_IS_DESKTOP
        ? {
            id: 'desktopLyric.classic.width',
            type: 'component',
            component: async () => import('./DesktopLyricWidthClassic.svelte'),
          }
        : null,
      {
        name: 'settings.desktop_lyric.color',
        id: 'desktopLyric.classic.style.lyricPlayedColor',
        type: 'component',
        component: async () => import('./DesktopLyricThemeClassic.svelte'),
      },

      {
        type: 'hr',
        name: 'settings.desktop_lyric.multiLine',
      },
      {
        field: 'desktopLyric.multiLine.style.isZoomActiveLrc',
        name: 'desktop_lyric.lrc_active_zoom_on',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.multiLine.isDelayScroll',
        name: 'settings.desktop_lyric.delay_scroll',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.multiLine.style.isFontWeightFont',
        name: 'settings.desktop_lyric.style_font_weight_font',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.multiLine.style.isFontWeightLine',
        name: 'settings.desktop_lyric.style_font_weight_line',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.multiLine.style.isFontWeightExtended',
        name: 'settings.desktop_lyric.style_font_weight_extended',
        type: 'boolean',
      },
      {
        field: 'desktopLyric.multiLine.direction',
        name: 'settings.desktop_lyric.direction',
        type: 'radio',
        enum: [
          { value: 'horizontal', name: 'settings.desktop_lyric.direction_horizontal' },
          { value: 'vertical', name: 'settings.desktop_lyric.direction_vertical' },
        ] satisfies Array<{ value: AnyListen.AppSetting['desktopLyric.multiLine.direction']; name: keyof Message }>,
      },
      {
        field: 'desktopLyric.multiLine.style.align',
        name: 'settings.desktop_lyric.style_align',
        type: 'radio',
        enum: [
          { value: 'left', name: 'settings.desktop_lyric.style_align_left' },
          { value: 'center', name: 'settings.desktop_lyric.style_align_center' },
          { value: 'right', name: 'settings.desktop_lyric.style_align_right' },
        ] satisfies Array<{ value: AnyListen.AppSetting['desktopLyric.multiLine.style.align']; name: keyof Message }>,
      },
      {
        field: 'desktopLyric.multiLine.scrollAlign',
        name: 'settings.desktop_lyric.scroll_align',
        type: 'radio',
        enum: [
          { value: 'top', name: 'settings.desktop_lyric.scroll_align_top' },
          { value: 'center', name: 'settings.desktop_lyric.scroll_align_center' },
        ] satisfies Array<{ value: AnyListen.AppSetting['desktopLyric.multiLine.scrollAlign']; name: keyof Message }>,
      },
      {
        name: 'settings.desktop_lyric.line_gap',
        type: 'component',
        component: async () => import('./DesktopLyricGap.svelte'),
      },
      {
        name: 'settings.desktop_lyric.font',
        type: 'component',
        component: async () => import('./DesktopLyricFont.svelte'),
      },
      {
        name: 'settings.desktop_lyric.color',
        type: 'component',
        component: async () => import('./DesktopLyricTheme.svelte'),
      },
    ],
  })
}
