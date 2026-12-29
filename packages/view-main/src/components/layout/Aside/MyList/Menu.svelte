<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { t } from '@/plugins/i18n'
  import Menu, { type MenuItem, type MenuList } from '@/components/base/Menu.svelte'
  import { LIST_IDS } from '@any-listen/common/constants'
  import { removeUserList, syncUserList } from './action'
  import { showListEditModal } from '@/components/apis/listEditModal'
  import { musicLibraryEvent } from '@/modules/musicLibrary/store/event'
  import { GENERAL_LIST_TYPES } from '@/shared/constants'
  import { getListMusics } from '@/modules/musicLibrary/actions'
  import { showNotify } from '@/components/apis/notify'
  import { buildDownloadCollectionMetaFromMyList, openCollectionDownloadModal } from '@/modules/download/actions'
  import { downloadStore } from '@/modules/download/store.svelte'

  let {
    onhide,
  }: {
    onhide?: () => void
  } = $props()

  type MenuType =
    | 'create'
    | 'edit'
    | 'sort'
    | 'duplicate'
    | 'update'
    | 'download'
    | 'sourceDetail'
    | 'import'
    | 'export'
    | 'remove'
  let menuVisible = $state.raw(false)
  let menuLocation = $state.raw({ x: 0, y: 0 })
  let menus = $state.raw<MenuList<MenuType>>([])
  let info: AnyListen.List.MyListInfo | null
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  let fetchingListStatus = new Set<string>()

  const setMenu = () => {
    if (!info) {
      menus = [{ action: 'create', label: $t('user_list_menu__create') }]
      return
    }
    let edit = false
    // let update = false
    let remove = false
    // let local_file = !listState.fetchingListStatus[listInfo.id]
    // let userList: AnyListen.List.UserListInfo
    switch (info.id) {
      case LIST_IDS.DEFAULT:
      case LIST_IDS.LOVE:
        break
      default:
        // userList = info as AnyListen.List.UserListInfo
        edit = true
        remove = true
        break
    }

    const fetching = fetchingListStatus.has(info.id)
    const isGeneral = GENERAL_LIST_TYPES.includes(info.type)
    const downloadTarget = buildDownloadCollectionMetaFromMyList(info)
    const existingCol = downloadTarget
      ? downloadStore.getCollectionDownloadState(downloadTarget.collection.collectionId)
      : null
    const downloadLabel = downloadTarget
      ? downloadTarget.autoSync
        ? existingCol?.autoSync
          ? $t('download.menu_manage_sync')
          : $t('download.menu_download_playlist')
        : existingCol
          ? $t('download.sync_new')
          : $t('download.menu_download_playlist')
      : ''

    menus = (
      [
        !isGeneral && { action: 'update', disabled: fetching, label: $t('user_list_menu__sync') },
        downloadTarget && { action: 'download', disabled: fetching, label: downloadLabel },
        { action: 'create', label: $t('user_list_menu__create') },
        { action: 'edit', disabled: !edit, label: $t('user_list_menu__edit') },
        null,
        { action: 'remove', disabled: !remove || fetching, label: $t('user_list_menu__remove') },
      ] satisfies Array<MenuList<MenuType>[number] | false>
    ).filter((m) => m !== false)
  }

  export const show = async (selectInfo: AnyListen.List.MyListInfo | null, position: { x: number; y: number }) => {
    info = selectInfo
    menuLocation = position
    setMenu()
    await tick()
    menuVisible = true
  }

  const handleClick = (menu: MenuItem<MenuType>) => {
    switch (menu.action) {
      case 'create':
        void showListEditModal(info?.id)
        break
      case 'edit':
        void showListEditModal(info!.id, true)
        break
      case 'update':
        void syncUserList(info!)
        break
      case 'download': {
        const targetInfo = info
        if (!targetInfo) break
        const target = buildDownloadCollectionMetaFromMyList(targetInfo)
        if (!target) break
        void getListMusics(targetInfo.id)
          .then((tracks) => {
            const existing = downloadStore.getCollectionDownloadState(target.collection.collectionId)
            if (!tracks.length && !(target.autoSync && existing?.autoSync)) {
              showNotify($t('download.empty_playlist'))
              return
            }
            openCollectionDownloadModal(target.collection, tracks, target.autoSync)
          })
          .catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err)
            showNotify($t('download.error_failed', { err: msg }))
          })
        break
      }
      case 'remove':
        void removeUserList(info!)
        break

      default:
        break
    }
    menuVisible = false
  }

  onMount(() => {
    const unsub = musicLibraryEvent.on('fetchingListStatusUpdated', (_id, status) => {
      if (status) fetchingListStatus.add(_id)
      else fetchingListStatus.delete(_id)
      if (info?.id != _id) return
      setMenu()
    })

    return () => {
      unsub()
      fetchingListStatus.clear()
    }
  })
</script>

<Menu bind:visible={menuVisible} {menus} location={menuLocation} onclick={handleClick} {onhide} />
