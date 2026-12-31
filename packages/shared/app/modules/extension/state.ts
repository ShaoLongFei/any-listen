export const extensionState: {
  extensionDir: string
  crashMessage: string | null
  // extensionList: Koda.Extension.Extension[]
  resources: Koda.Extension.ResourceList
} = {
  extensionDir: '',
  crashMessage: null,
  // extensionList: [],
  resources: {
    resources: {},
    listProvider: [],
    commands: [],
  },
}
