import { getThemeSetting } from '@/app/modules/theme'

import type { ExposeClientFunctions } from '.'

// 暴露给前端的方法
export const createExposeTheme = () => {
  return {
    async getThemeSetting(event) {
      return getThemeSetting()
    },
  } satisfies Partial<ExposeClientFunctions>
}
