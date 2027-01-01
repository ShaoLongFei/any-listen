import { extensionEvent } from '../extension'
import type { ExtensionServiceTypes } from '../worker/utils'

let extensionService: ExtensionServiceTypes

export const initService = async (_extensionService: ExtensionServiceTypes) => {
  extensionService = _extensionService
  resourceState.resources = (await extensionService.getResourceList()).resources
  extensionEvent.on('extensionEvent', (event) => {
    if (event.action != 'resourceUpdated') return
    resourceState.resources = event.data.resources
  })
}

export const services = {
  get extensionService() {
    return extensionService
  },
}

export const resourceState: {
  resources: Partial<
    Record<
      Koda.Extension.ResourceAction,
      Array<{
        id: string
        name: string
        extensionId: string
      }>
    >
  >
} = {
  resources: {},
}
