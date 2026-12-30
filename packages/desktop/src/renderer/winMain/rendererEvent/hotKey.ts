import { getHotkeyStatus } from '@/modules/hotKey'

import type { ExposeFunctions } from '.'

// 仅 Desktop 端暴露给前端的方法
export const createExposeHotkey = () => {
  return {
    async getHotkeyStatus() {
      return getHotkeyStatus()
    },
  } satisfies Partial<ExposeFunctions>
}
