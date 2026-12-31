import { initTimeout } from '@/apis/global'

import { initState } from './state'

// let extension: Koda.Extension.Extension
// export const registerExtension = (_extension: Koda.Extension.Extension) => {
//   extension = _extension
// }

export const initHost = (key: string, env: Koda.ExtensionVM.Env, extension: Koda.ExtensionVM.Extension) => {
  initState(key, env, extension)
  initTimeout()
}
