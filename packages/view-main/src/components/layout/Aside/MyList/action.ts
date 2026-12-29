import { showSimpleConfirmModal } from '@/components/apis/dialog'
import { showNotify } from '@/components/apis/notify'
import {
  removeUserList as removeUserListRemote,
  setFetchingListStatus,
  syncUserList as syncUserListRemote,
} from '@/modules/musicLibrary/store/actions'
import { i18n } from '@/plugins/i18n'

export const syncUserList = async (listInfo: AnyListen.List.MyListInfo) => {
  setFetchingListStatus(listInfo.id, true)
  await syncUserListRemote(listInfo.id)
    .catch((e: Error) => {
      showNotify(i18n.t('user_list__sync_failed', { name: listInfo.name, err: e.message }))
      throw e
    })
    .finally(() => {
      setFetchingListStatus(listInfo.id, false)
    })
  showNotify(i18n.t('user_list__sync_successful', { name: listInfo.name }))
}

export const removeUserList = async (listInfo: AnyListen.List.MyListInfo) => {
  const confirm = await showSimpleConfirmModal(i18n.t('lists.remove_tip', { name: listInfo.name }), {
    cancelBtn: i18n.t('cancel_button_text_2'),
    confirmBtn: i18n.t('confirm_button_text_2'),
  })
  if (!confirm) return

  await removeUserListRemote([listInfo.id]).catch((e: Error) => {
    showNotify(i18n.t('user_list__remove_failed', { name: listInfo.name, err: e.message }))
  })
}

export { updateUserListPosition } from '@/modules/musicLibrary/store/actions'
