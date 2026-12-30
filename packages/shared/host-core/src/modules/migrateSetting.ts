import { parsePersistedSettings } from '@any-listen/app/utils/boundarySchemas'

export interface MigrateSettingHooks {
  migrateHostVersion?: (setting: Record<string, unknown>) => void
}

export const migrateCommonSetting = (
  setting: Record<string, unknown>,
  hooks?: MigrateSettingHooks
): Record<string, unknown> => {
  const parsed = parsePersistedSettings(setting)
  const next: Record<string, unknown> = parsed.ok ? { ...parsed.value.sanitized } : {}

  hooks?.migrateHostVersion?.(next)

  switch (next.version) {
    case '1.0.0': {
      next.version = '1.0.1'
      if (next['common.playBarProgressStyle'] == 'mini') next['common.playBarProgressStyle'] = 'centerControl'
      if (next['playDetail.style.fontSize'] == 120) next['playDetail.style.fontSize'] = 100
      if (next['playDetail.style.align'] == 'center') next['playDetail.style.align'] = 'left'
      // falls through
    }
    case '1.0.1': {
      next.version = '1.0.2'
      next['player.isPlayAwlrc'] ||= true
      next['player.isSavePlayTime'] ||= true
      // falls through
    }
    case '1.0.2':
    case '1.0.3': {
      next.version = '1.0.4'
      if (
        next['playDetail.style.fontSize'] == 100 &&
        next['playDetail.style.fontWeight'] == true &&
        next['playDetail.isDelayScroll'] == true
      ) {
        next['playDetail.style.fontSize'] = 80
        next['playDetail.style.fontWeight'] = false
        next['playDetail.isDelayScroll'] = false
      }
      // falls through
    }
  }

  next['onlineResource.enable'] = true
  next['common.tryAutoUpdate'] = false

  return next
}
