import { getThemeSetting } from '@/modules/theme'

import type { ExposeFunctions } from '.'

// 暴露给前端的方法
export const createExposeTheme = () => {
  return {
    async getThemeSetting(event) {
      return getThemeSetting()
    },
  } satisfies Partial<ExposeFunctions>
}
