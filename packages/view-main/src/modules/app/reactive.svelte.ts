import { useSettingValue } from '@/modules/setting/reactive.svelte'
import { getFontSizeWithScreen } from '@/shared'

import { settingEvent } from '../setting/store/event'
import { appEvent } from './store/event'
import { appState } from './store/state'

export const useAppAeady = () => {
  let appAeady = $state.raw(false)

  const unsubscribe = settingEvent.on('inited', () => {
    appAeady = true
  })
  const unsubscribe2 = appEvent.on('desconnected', () => {
    appAeady = false
  })

  $effect(() => {
    return () => {
      unsubscribe()
      unsubscribe2()
    }
  })

  return {
    get appAeady() {
      return appAeady
    },
  }
}

export const useIsFullscreen = () => {
  let isFullscreen = $state.raw(appState.isFullscreen)

  const unsubscribe = appEvent.on('fullscreen', (val) => {
    isFullscreen = val
  })

  $effect(() => {
    return () => {
      unsubscribe()
    }
  })

  return {
    get isFullscreen() {
      return isFullscreen
    },
  }
}

export const useListItemHeight = (height: number) => {
  const fontSize = useSettingValue('common.fontSize')
  let listItemHeight = $state.raw(Math.ceil((appState.isFullscreen ? getFontSizeWithScreen() : fontSize.val) * height))

  $effect(() => {
    return appEvent.on('fullscreen', (val) => {
      listItemHeight = Math.ceil((val ? getFontSizeWithScreen() : fontSize.val) * height)
    })
  })
  return {
    get val() {
      return listItemHeight
    },
  }
}
