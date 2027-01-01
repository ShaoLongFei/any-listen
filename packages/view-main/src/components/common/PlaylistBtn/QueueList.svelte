<script lang="ts">
  import VirtualizedList from '@/components/base/VirtualizedList.svelte'
  import Empty from '@/components/material/Empty.svelte'
  import { useListItemHeight } from '@/modules/app/reactive.svelte'
  import { playInfo, playList, playMusicInfo } from '@/modules/player/reactive.svelte'
  import { playerState } from '@/modules/player/store/state'
  import { planSuccessors } from '@/modules/player/store/successors'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'

  import ListItem from './ListItem.svelte'
  import { musicClick } from './shared'

  let { onlocate }: { onlocate?: () => void } = $props()

  let listItemHeight = useListItemHeight(3.3)
  let picstyle = $derived(`height:${listItemHeight.val * 0.74}px; width:${listItemHeight.val * 0.74}px;`)
  const togglePlayMethod = useSettingValue('player.togglePlayMethod')

  // Single source of truth for "Up Next" badge: shares `planSuccessors` (`upNext` + deterministic `shuffleOrder`)
  // with audio preparation and `skipNext`.
  let nextUpItemId = $derived.by(() => {
    void $playList
    void $playMusicInfo
    void $playInfo
    const mode = togglePlayMethod.val
    return planSuccessors(playerState, mode, 1)[0]?.info.itemId ?? null
  })
</script>

<div class="container">
  {#if $playList.length}
    <VirtualizedList
      list={$playList}
      initialscrollindex={playerState.playInfo.index}
      initialscrollindexoffset={-100}
      keyname="itemId"
      containerclass="list"
      itemheight={listItemHeight.val}
      contain="content"
      scrollbaroffset="2px"
    >
      {#snippet row(item, index)}
        <ListItem
          info={item}
          {picstyle}
          {index}
          playing={$playMusicInfo?.itemId === item.itemId}
          upnext={nextUpItemId === item.itemId}
          {onlocate}
          onclick={(isKey) => {
            musicClick(index)
            if (isKey) musicClick(index)
          }}
        />
      {/snippet}
    </VirtualizedList>
  {:else}
    <Empty />
  {/if}
</div>

<style lang="less">
  .container {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    max-height: 100%;
    overflow: hidden;
  }
</style>
