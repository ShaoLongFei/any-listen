<script lang="ts">
  import MusicList from '@/components/common/MusicList/MusicList.svelte'
  import Pagination from '@/components/material/Pagination.svelte'
  import { search } from '@/modules/resource/search/music/actions'
  import { query, getLocation } from '@/plugins/routes'
  import { urlParamKeyMap, type SourceType } from '../../shared.svelte'
  import { tick, untrack, type ComponentExports } from 'svelte'
  import { pushRoute, replaceRoute } from '@/modules/resource/actions'
  import { encodeSearchOriginListId } from '@/modules/player/store/queueOrigin'

  import { latestRequest, resultState } from '../../catalog'
  import ResultNotice from '../ResultNotice.svelte'

  let { source }: { source?: SourceType } = $props()
  let list = $state.raw<Koda.Music.MusicInfoOnline[]>([])
  let listInfo = $state<{
    total: number
    page: number
    limit: number
    loading: boolean
    error: boolean
    id: string
  }>({ total: 0, page: 1, limit: 20, loading: true, error: false, id: 'search' })
  let musicList = $state<ComponentExports<typeof MusicList> | null>(null)
  const beginRequest = latestRequest()
  const searchInfo = {
    extId: '',
    source: '',
    text: '',
  }
  const keyword = $derived(($query[urlParamKeyMap.query] || '').trim())
  const status = $derived(resultState(keyword, listInfo.loading, listInfo.error, list.length))

  const handleSearch = (page: number, text?: string) => {
    searchInfo.extId = source!.extensionId
    let extId = searchInfo.extId
    searchInfo.source = source!.id
    let sourceId = searchInfo.source
    if (text != null) searchInfo.text = text
    listInfo.page = page
    const searchId = encodeSearchOriginListId({
      extId,
      source: sourceId,
      text: searchInfo.text,
      page,
    })
    const current = beginRequest()
    list = []
    listInfo.loading = true
    const { promise, total } = search(extId, sourceId, searchInfo.text, '', page, listInfo.limit)
    listInfo.total = total
    listInfo.id = searchId
    void promise
      .then(({ list: _list, total, limit, page }) => {
        if (!current()) return
        if (listInfo.total !== total) listInfo.total = total
        if (listInfo.limit !== limit) listInfo.limit = limit
        if (listInfo.page !== page) listInfo.page = page
        listInfo.error = false
        list = _list
        listInfo.loading = false

        const {
          location,
          query: { mid, ...q },
        } = getLocation()
        if (mid) {
          void tick().then(() => {
            if (!current()) return
            const idx = _list.findIndex((m) => m.id == mid)
            if (idx != -1) {
              musicList?.setScrollIndex(idx, false)
            }
            replaceRoute(location, q)
          })
        }
      })
      .catch((err) => {
        console.log(err)
        if (!current()) return
        listInfo.error = true
        list = []
      })
      .finally(() => {
        if (!current()) return
        listInfo.loading = false
      })
  }

  $effect(() => {
    if (!source) return
    let page = 1
    if ($query[urlParamKeyMap.page]) {
      let p = parseInt($query[urlParamKeyMap.page])
      if (Number.isNaN(p)) p = 1
      page = p
    }
    const text = keyword
    if (text) untrack(() => handleSearch(page, text))
    return () => { beginRequest() }
  })
</script>

<div class="music-list">
  {#if status !== 'ready'}
    <ResultNotice state={status} onretry={() => handleSearch(listInfo.page, keyword)} />
  {:else if source}
    <MusicList
      bind:this={musicList}
      {list}
      miniheader
      loading={listInfo.loading}
      error={listInfo.error}
      source="search"
      listinfo={{
        id: listInfo.id,
        name: 'search',
        type: 'online',
        count: listInfo.total,
        listMeta: {
          extensionId: searchInfo.extId,
          source: searchInfo.source,
          query: searchInfo.text,
          page: listInfo.page,
        },
        // TODO: save list
      }}
      onreload={() => handleSearch(listInfo.page, keyword)}
    />
    {#if listInfo.total > listInfo.limit}<div class="pagination">
      <Pagination
        btnlength={5}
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
    </div>{/if}
  {/if}
</div>

<style lang="less">
  .music-list {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }
  .pagination {
    display: flex;
    flex: none;
    justify-content: center;
    padding: 10px 16px 12px;
    border-top: 1px solid var(--journal-line);
    background: var(--journal-paper);
  }
</style>
