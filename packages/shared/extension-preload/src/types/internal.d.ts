/* eslint-disable @typescript-eslint/naming-convention */

// type AllActions = Koda.ExtensionVM.HostCallActions

// type HostCallData = {
//   [K in keyof AllActions as AllActions[K] extends undefined ? never : K]: AllActions[K]
// }
// type HostCallEmptyData = {
//   [K in keyof AllActions as AllActions[K] extends undefined ? K : never]: AllActions[K]
// }

// declare function _HostCall<T extends keyof HostCallEmptyData>(action: T): void

// declare function _HostCall<T extends keyof HostCallData>(action: T, data?: HostCallData[T]): void

declare global {
  // const HostCall: typeof _HostCall

  var env_setup: Koda.ExtensionVM.VMContext['env_setup']
  var onmessage: Koda.ExtensionVM.VMContext['onmessage']
  var postmessage: Koda.ExtensionVM.VMContext['postmessage']
  var vmFeature: Koda.ExtensionVM.VMContext['vmFeature']
}

export {}
