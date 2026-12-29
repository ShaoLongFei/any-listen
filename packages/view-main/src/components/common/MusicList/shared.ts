import type { ListInfo } from './type'

export const getListMetaInfo = (listInfo: ListInfo) => {
  switch (listInfo.type) {
    case 'default':
    case 'general':
      return undefined
    default:
      return listInfo.listMeta
  }
}
