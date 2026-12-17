import { onConnected } from '@/modules/app/shared'

import { getThemeSetting } from './store/action'
import { updateTheme } from './store/commit'

const init = async () => {
  const theme = await getThemeSetting()
  updateTheme(theme)
}

export const initTheme = () => {
  onConnected(() => {
    void init()
  })
}
