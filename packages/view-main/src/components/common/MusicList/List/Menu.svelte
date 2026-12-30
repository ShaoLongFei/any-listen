<script lang="ts">
  import { tick } from 'svelte'
  import { t } from '@/plugins/i18n'
  import Menu, { type MenuList } from '@/components/base/Menu.svelte'
  import { copyName, dislikeMusic, playMusicLater, removeMusic, updateMusicPosition } from './action'
  import { hasDislike } from '@/modules/dislikeList/store/actions'
  import type { MenuSelectInfo } from '../type'
  import { showMusicAddModal } from '@/components/apis/musicAddModal'
  import { showMusicCommentModal } from '@/components/apis/musicCommentModal'
  import { showMusicToggleModal } from './components/MusicToggleModal'
  import { showMusicSortModal } from './components/MusicSortModal'
  import { openSingleDownloadModal } from '@/modules/download/actions'

  let {
    source,
    onplay,
    onhide,
    oncancelmulti,
  }: {
    source: AnyListen.Player.SourceType
    onplay: (musicInfo: AnyListen.Music.MusicInfo) => Promise<void>
    onhide?: () => void
    oncancelmulti: () => void
  } = $props()

  type MenuType =
    | 'play'
    | 'download'
    | 'playLater'
    | 'addTo'
    | 'moveTo'
    | 'detail'
    | 'sort'
    | 'toggleSource'
    | 'comment'
    | 'copyName'
    | 'sourceDetail'
    | 'search'
    | 'dislike'
    | 'remove'
  let menuVisible = $state.raw(false)
  let menuLocation = $state.raw({ x: 0, y: 0 })
  let menus = $state.raw<MenuList<MenuType>>([])
  let selectInfo: MenuSelectInfo

  const setMenu = () => {
    let dislike = hasDislike(selectInfo.musicInfo)
    const local = source === 'local'
    const selectedCount = selectInfo.selectedList.length
    const downloadLabel =
      selectedCount > 1
        ? $t('download.menu_batch', { count: selectedCount })
        : $t('user_list_music_menu__download')
    const newMenu: Array<MenuList<MenuType>[number] | false> = [
      { action: 'play', label: $t('user_list_music_menu__play') },
      { action: 'playLater', label: $t('user_list_music_menu__play_later') },
      { action: 'download', label: downloadLabel },
      null,
      { action: 'addTo', label: $t('user_list_music_menu__add_to') },
      local && { action: 'moveTo', label: $t('user_list_music_menu__move_to') },
      local && { action: 'sort', label: $t('user_list_music_menu__sort') },
      local && { action: 'toggleSource', label: $t('user_list_music_menu__toggle_source') },
      null,
      { action: 'comment', label: $t('user_list_music_menu__comment') },
      { action: 'copyName', label: $t('user_list_music_menu__copy_name') },
      null,
      { action: 'dislike', disabled: dislike, label: $t('user_list_music_menu__dislike') },
      local && { action: 'remove', label: $t('user_list_music_menu__remove') },
    ]
    menus = newMenu.filter((m) => m !== false) as MenuList<MenuType>
  }

  export const show = async (_selectInfo: MenuSelectInfo, position: { x: number; y: number }) => {
    selectInfo = _selectInfo
    menuLocation = position
    setMenu()
    await tick()
    menuVisible = true
  }

  const handleClick = (menu: NonNullable<(typeof menus)[number]>) => {
    switch (menu.action) {
      case 'play':
        void onplay?.(selectInfo.musicInfo)
        break
      case 'playLater':
        void playMusicLater(
          selectInfo.listId,
          selectInfo.musicInfo,
          selectInfo.selectedList,
          source,
          selectInfo.onRemoveAllSelected
        )
        break
      case 'download': {
        const targets = selectInfo.selectedList.length ? selectInfo.selectedList : [selectInfo.musicInfo]
        openSingleDownloadModal(targets)
        break
      }
      case 'addTo':
        void showMusicAddModal(
          false,
          selectInfo.listId,
          selectInfo.selectedList.length ? selectInfo.selectedList : [selectInfo.musicInfo]
        )
        break
      case 'moveTo':
        void showMusicAddModal(
          true,
          selectInfo.listId,
          selectInfo.selectedList.length ? selectInfo.selectedList : [selectInfo.musicInfo]
        )
        break
      case 'sort': {
        const mInfo = selectInfo.musicInfo
        const selectedLength = selectInfo.selectedList.length
        void showMusicSortModal(mInfo, selectedLength).then((num) => {
          if (num == null) return
          if (selectInfo.musicInfo !== mInfo || selectInfo.selectedList.length !== selectedLength) return
          const musics = selectInfo.selectedList.length ? selectInfo.selectedList : [selectInfo.musicInfo]
          void updateMusicPosition(
            selectInfo.listId,
            num,
            musics.map((m) => m.id)
          ).then(() => {
            oncancelmulti()
          })
        })
        break
      }
      case 'comment':
        void showMusicCommentModal(selectInfo.musicInfo)
        break
      case 'copyName':
        copyName(selectInfo.musicInfo)
        break
      case 'toggleSource':
        void showMusicToggleModal(selectInfo.musicInfo, selectInfo.listId)
        break
      case 'dislike':
        void dislikeMusic(selectInfo.musicInfo)
        break
      case 'remove':
        void removeMusic(selectInfo.listId, selectInfo.musicInfo, selectInfo.selectedList, selectInfo.onRemoveAllSelected)
        break

      default:
        break
    }
    menuVisible = false
  }
</script>

<Menu bind:visible={menuVisible} {menus} location={menuLocation} onclick={handleClick} {onhide} />
