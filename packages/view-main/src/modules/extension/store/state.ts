export interface InitState {
  extensionList: Koda.Extension.Extension[]
  onlineExtensionList: Koda.IPCExtension.OnlineListItem[]
  status: 'LOADING' | 'STARTING' | 'IDLE'
  crashMessage: string | null
  resourceList: Koda.Extension.ResourceList
  newVersionInfo: Koda.IPCExtension.EventVersionInfoUpdated
}

export const extensionState: InitState = {
  extensionList: [],
  onlineExtensionList: [],
  status: 'IDLE',
  crashMessage: null,
  resourceList: {
    resources: {},
    listProvider: [],
    commands: [],
  },
  newVersionInfo: {},
}
