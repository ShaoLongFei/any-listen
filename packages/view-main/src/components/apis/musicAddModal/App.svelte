<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import { t } from '@/plugins/i18n'
  import { defaultLists, useUserList } from '@/modules/musicLibrary/reactive.svelte'
  import { useListItemHeight } from '@/modules/app/reactive.svelte'
  import ListItem from './ListItem.svelte'
  import { getMusicExistListIds } from '@/modules/musicLibrary/actions'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { addMusic, moveMusic } from './shared'
  import { GENERAL_LIST_TYPES } from '@/shared/constants'
  import { LIST_IDS } from '@any-listen/common/constants'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  const listItemHeight = useListItemHeight(3.2)
  const picStyle = $derived(`height:${listItemHeight.val * 0.78}px;width:${listItemHeight.val * 0.78}px;`)

  let visible = $state(false)
  let isMove = $state(false)
  let listId = ''
  let musicInfos = $state.raw<AnyListen.Music.MusicInfo[]>([])
  let existListIds = $state.raw<string[]>([])
  let title = $derived(
    musicInfos.length > 1
      ? isMove
        ? $t('music_add_modal__multiple_move_title', { num: musicInfos.length })
        : $t('music_add_modal__multiple_add_title', { num: musicInfos.length })
      : isMove
        ? $t('music_add_modal__move_title', { name: musicInfos[0]?.name ?? '' })
        : $t('music_add_modal__add_title', { name: musicInfos[0]?.name ?? '' })
  )

  const userLists = useUserList(null)
  const lists = $derived(
    [...$defaultLists, ...userLists.val].filter(
      (l) => l.id != listId && l.id != LIST_IDS.DEFAULT && GENERAL_LIST_TYPES.includes(l.type)
    )
  )

  const closeModal = () => {
    visible = false
  }

  const handleClick = (toId: string) => {
    if (isMove) {
      void moveMusic(listId, toId, musicInfos)
    } else {
      void addMusic(toId, musicInfos)
    }
    closeModal()
  }

  export const show = (_isMove: boolean, _listId: string, _musicInfos: AnyListen.Music.MusicInfo[]) => {
    isMove = _isMove
    listId = _listId
    musicInfos = _musicInfos
    existListIds = []
    if (musicInfos.length == 1) {
      void getMusicExistListIds(musicInfos[0].id).then((ids) => {
        existListIds = ids
      })
    }
    visible = true
  }
</script>

<Modal bind:visible teleport="#root" width="min(640px, 92vw)" maxheight="80%" {onafterleave}>
  <main class="main">
    <div class="header">
      <h2>{title}</h2>
    </div>
    <div class="content">
      <div class="list" {@attach verticalScrollbar({ offset: '2px' })}>
        {#each lists as list (list.id)}
          <ListItem
            picstyle={picStyle}
            listinfo={list}
            onclick={() => {
              handleClick(list.id)
            }}
            disabled={existListIds.includes(list.id)}
          />
        {/each}
      </div>
    </div>
  </main>
</Modal>

<style lang="less">
  .main {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-height: 0;
  }

  .header {
    flex: none;
    padding: 16px 20px 12px;
    border-bottom: 1px solid var(--journal-line);

    h2 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: 16px;
      font-weight: 700;
      color: var(--journal-ink);
      word-break: break-word;
    }
  }

  .content {
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    min-height: 0;
    padding: 12px 16px 16px;
    overflow: hidden;
  }

  .list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr));
    gap: 8px;
    align-content: start;
    max-height: 100%;
  }
</style>
