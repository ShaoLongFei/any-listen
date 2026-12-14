<script lang="ts">
  import MusicList from '@/components/common/MusicList/MusicList.svelte'
  import Pagination from '@/components/material/Pagination.svelte'
  import { search } from '@/modules/resource/search/music/actions'
  import { query, getLocation } from '@/plugins/routes'
  import { urlParamKeyMap, type SourceType } from '../../shared.svelte'
  import { tick, untrack, type ComponentExports } from 'svelte'
  import { pushRoute, replaceRoute } from '@/modules/resource/actions'
  import { generateId } from '@any-listen/common/common'

  import { latestRequest, resultState } from '../../catalog'
  import ResultNotice from '../ResultNotice.svelte'

  let { source }: { source?: SourceType } = $props()
  let list = $state.raw<AnyListen.Music.MusicInfoOnline[]>([])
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
    const searchId = generateId()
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
    container: music-results / inline-size;
  }
  /* Keep the shared list's virtual row height, selection and player handlers intact. */
  .music-list :global(.view-container > .header:first-child) {
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    padding: 8px 0;
    border-bottom: 1px solid var(--journal-line);
  }
  .music-list :global(.btns) { gap: 6px; }
  .music-list :global(.header > .btns .btn) {
    --color-button-font: var(--journal-ink);
    --color-button-background: var(--journal-side);
    --color-button-background-hover: var(--journal-line);
    --color-button-background-active: var(--journal-line);
    --size: 32px;
    min-height: 32px;
    border-radius: 3px;
  }
  .music-list :global(.header > .btns:first-child .btn:first-child) {
    --color-button-font: white;
    --color-button-background: var(--journal-accent);
    --color-button-background-hover: var(--journal-ink);
    --color-button-background-active: var(--journal-ink);
  }
  .music-list :global(.my-list [role='button'].container) { border-radius: 0; border-bottom: 1px solid var(--journal-line); }
  .music-list :global(.name-left > .name) { color: var(--journal-ink); font-weight: 650; }
  .music-list :global(.list-item-cell:last-child) { color: var(--journal-muted); font-variant-numeric: tabular-nums; }
  @container music-results (max-width: 570px) {
    .music-list :global(.my-list [role='button'].container) {
      display: grid;
      grid-template: 'art title time' 1fr 'art artist time' 1fr / auto minmax(0, 1fr) auto;
      gap: 0 8px;
      padding-block: 2px;
    }
    .music-list :global(.my-list .container > .pic) { grid-area: art; }
    .music-list :global(.my-list .container > .name-cell) { grid-area: title; align-self: end; }
    .music-list :global(.my-list .name-left .label) { display: none; }
    .music-list :global(.my-list .name-cell + .list-item-cell) { grid-area: artist; align-self: start; color: var(--journal-muted); font-size: 12px; }
    .music-list :global(.my-list .list-item-cell:nth-last-child(2)) { display: none; }
    .music-list :global(.my-list .list-item-cell:last-child) { grid-area: time; }
    .music-list :global(.header:has(.num) > span:nth-last-child(2)),
    .music-list :global(.header:has(.num) > span:nth-last-child(3)) { display: none; }
  }
  .pagination {
    display: flex;
    justify-content: center;
    padding: 10px 0;
  }
</style>
