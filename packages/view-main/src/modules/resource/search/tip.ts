import { extensionState } from '@/modules/extension/store/state'
import { settingState } from '@/modules/setting/store/state'
import { tipSearch as tipSearchRemote } from '@/shared/ipc/resource'

import { createTipSearchCacheController } from './tipCore'

const controller = createTipSearchCacheController((params) => tipSearchRemote(params))

export const reset = (extId: string, source: string, keyword: string): void => {
  controller.reset(extId, source, keyword)
}

export const resetAll = (): void => {
  controller.resetAll()
}

const getSource = () => {
  const list = extensionState.resourceList.resources.tipSearch ?? []
  if (!list.length) return null
  return (
    (settingState.setting['onlineResource.tipSearchSource'] &&
      list.find((item) => item.id === settingState.setting['onlineResource.tipSearchSource'])) ||
    list[0]
  )
}

export const getData = (extensionId: string, source: string, keyword: string): Promise<string[]> =>
  controller.getData(extensionId, source, keyword)

export const tipSearch = async (keyword: string): Promise<string[]> => {
  const source = getSource()
  if (!source) return []
  return getData(source.extensionId, source.id, keyword)
}
