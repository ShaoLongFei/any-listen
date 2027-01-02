<script lang="ts">
  import Pagination from '@/components/material/Pagination.svelte'
  import { getLocation, query } from '@/plugins/routes'
  import { urlParamKeyMap } from '../../shared.svelte'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import ListItem from './ListItem.svelte'
  import Loading from '@/components/base/Loading.svelte'
  import Empty from '@/components/material/Empty.svelte'
  import { pushRoute } from '@/modules/resource/actions'
  import { catalogScroll } from '../../catalog'
  import { tick } from 'svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { previewSonglist } from '@/modules/resource/songlist/detail/actions'
  import { claimListPreviews } from '@/modules/player/preparation'
  import type { SourceType } from '../../shared.svelte'

  let grid = $state<HTMLUListElement>()

  let {
    list,
    listInfo,
    source,
    sId,
    onreload,
  }: {
    list: Koda.Resource.SongListItem[]
    listInfo: {
      total: number
      page: number
      limit: number
      loading: boolean
      error: boolean
    }
    source?: SourceType
    sId: string
    onreload?: () => void
  } = $props()

  const prefetch = useSettingValue('player.audioPrefetch')

  // Defensive deduplication so external/custom providers cannot trigger Svelte 5 duplicate-key crashes.
  const uniqueList = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const seen = new Set<string>()
    const out: Koda.Resource.SongListItem[] = []
    for (const item of list) {
      if (!item?.id || seen.has(item.id)) continue
      seen.add(item.id)
      out.push(item)
    }
    return out
  })

  $effect(() => {
    if (!prefetch.val || !source || listInfo.loading || listInfo.error || !uniqueList.length) return
    const extId = source.extensionId
    const sourceId = source.id
    return claimListPreviews('playlist:square', uniqueList, (item) => previewSonglist(extId, sourceId, item.id, 1))
  })

  $effect(() => {
    if (grid && list.length && !listInfo.loading) {
      const targetTop = catalogScroll.read($query)
      void tick().then(() => {
        if (grid) grid.scrollTop = targetTop
      })
    }
  })
</script>

<div class="songlist-list">
  <div class="list-container">
    <ul
      bind:this={grid}
      onclickcapture={() => grid && catalogScroll.save($query, grid.scrollTop)}
      {@attach verticalScrollbar({ offset: '4px' })}
    >
      {#each uniqueList as item (item.id)}
        <ListItem {item} {sId} {source} />
      {/each}
    </ul>
  </div>
  {#if listInfo.total > listInfo.limit}
    <div class="pagination">
      <Pagination
        count={listInfo.total}
        page={listInfo.page}
        limit={listInfo.limit}
        onclick={(page) => {
          const loc = getLocation()
          pushRoute(loc.location, {
            ...loc.query,
            [urlParamKeyMap.page]: page,
          })
        }}
      />
    </div>
  {/if}
  {#if !list.length && !listInfo.loading && !listInfo.error}
    <Empty />
  {/if}
  <Loading loading={listInfo.loading} error={listInfo.error} {onreload} />
</div>

<style lang="less">
  .songlist-list {
    position: relative;
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  .list-container {
    position: relative;
    display: flex;
    flex: auto;
    min-height: 0;

    ul {
      display: grid;
      flex: 1;
      grid-template-columns: repeat(auto-fill, minmax(min(156px, 44%), 1fr));
      gap: 20px 16px;
      align-content: flex-start;
      min-height: 0;
      padding: 16px clamp(14px, 2.5vw, 28px) 24px;
      overflow: hidden;
    }
  }

  .pagination {
    display: flex;
    flex: none;
    justify-content: center;
    padding: 10px 16px 12px;
    border-top: 1px solid var(--journal-line);
    background: var(--journal-toolbar-glass);
    backdrop-filter: blur(var(--journal-glass-blur));
  }
</style>
