<script lang="ts">
  import { claimTopTracks } from '@/modules/player/preparation'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { t } from '@/plugins/i18n'
  import MusicList from '@/components/common/MusicList/MusicList.svelte'
  import Pagination from '@/components/material/Pagination.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { showNotify } from '@/components/apis/notify'
  import { detail, songlistDetailAll } from '@/modules/resource/songlist/detail/actions'
  import { openCollectionDownloadModal } from '@/modules/download/actions'
  import { downloadStore } from '@/modules/download/store.svelte'
  import { location, query, getLocation } from '@/plugins/routes'
  import { tick, untrack, type ComponentExports } from 'svelte'
  import { urlParamKeyMap, useActiveSource } from '../../shared.svelte'
  import { saveList, saveListAsGeneral } from './action'
  import { pushRoute, replaceRoute, setLastHistory } from '@/modules/resource/actions'
  import { entityStore } from '@/stores/entities.svelte'
  import { generateId } from '@koda/common/common'

  const DEFAULT_DETAIL_LIMIT = 10000

  const prefetch = useSettingValue('player.audioPrefetch')
  const activeSource = useActiveSource('songlist', 'songlist')

  let list = $state.raw<Koda.Music.MusicInfoOnline[]>([])
  let info = $state<Koda.Resource.SongListDetailInfo | null>(null)
  let listInfo = $state<{
    total: number
    page: number
    limit: number
    loading: boolean
    error: boolean
  }>({ total: 0, page: 1, limit: DEFAULT_DETAIL_LIMIT, loading: false, error: false })
  const searchInfo = {
    searchId: '',
    extId: '',
    source: '',
    id: '',
  }
  let musicList = $state<ComponentExports<typeof MusicList> | null>(null)
  let requestParams: unknown[] = []
  let preparingDownload = $state(false)
  const downloadCollectionId = $derived(
    activeSource.val?.id && $query.id ? `online:${activeSource.val.id}:${$query.id}` : ''
  )
  const existingDownloadCol = $derived(
    downloadCollectionId ? downloadStore.getCollectionDownloadState(downloadCollectionId) : null
  )

  const handleDownloadAll = async () => {
    if (!activeSource.val || !searchInfo.id || listInfo.loading || listInfo.error || !list.length || preparingDownload) {
      return
    }
    const reqSearchId = searchInfo.searchId
    const colId = `online:${searchInfo.source}:${searchInfo.id}`
    const extId = searchInfo.extId
    const source = searchInfo.source
    const id = searchInfo.id
    const name = info?.name ?? id
    const description = info?.desc ?? null
    const coverUrl = info?.img ?? null
    preparingDownload = true
    try {
      const tracks = listInfo.total > list.length ? await songlistDetailAll(extId, source, id) : list
      if (searchInfo.searchId !== reqSearchId) return
      if (!tracks.length) {
        showNotify($t('download.empty_playlist'))
        return
      }
      openCollectionDownloadModal(
        {
          collectionId: colId,
          kind: 'online',
          sourceListId: id,
          sourcePlatform: source,
          name,
          description,
          coverUrl,
        },
        tracks,
        false
      )
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.error_failed', { err: msg }))
    } finally {
      preparingDownload = false
    }
  }

  const handleFetch = (page: number, id?: string) => {
    const nextExtId = activeSource.val!.extensionId
    const nextSourceId = activeSource.val!.id
    const nextId = id != null ? id : searchInfo.id
    const targetChanged =
      nextExtId !== searchInfo.extId || nextSourceId !== searchInfo.source || nextId !== searchInfo.id

    searchInfo.extId = nextExtId
    searchInfo.source = nextSourceId
    searchInfo.id = nextId
    searchInfo.searchId = generateId()
    const searchId = searchInfo.searchId

    if (targetChanged) {
      listInfo.limit = DEFAULT_DETAIL_LIMIT
      list = []
      info = null
    }
    listInfo.page = page
    requestParams = [page, searchInfo.id]
    listInfo.error = false
    listInfo.loading = true
    const { promise, total, info: cachedInfo } = detail(nextExtId, nextSourceId, searchInfo.id, page, listInfo.limit)
    listInfo.total = total
    if (targetChanged && cachedInfo) info = cachedInfo
    void promise
      .then(({ list: _list, info: _info, total, limit, page }) => {
        if (searchId != searchInfo.searchId) return
        if (listInfo.total !== total) listInfo.total = total
        if (limit > 0 && listInfo.limit !== limit) listInfo.limit = limit
        if (listInfo.page !== page) listInfo.page = page
        listInfo.error = false
        list = _list
        info = _info

        const {
          location,
          query: { mid, ...q },
        } = getLocation()
        if (mid) {
          void tick().then(() => {
            const targetKey = entityStore.resolveTrackId(mid)
            const idx = _list.findIndex((m) => entityStore.resolveTrackId(m) === targetKey)
            if (idx != -1) {
              musicList?.setScrollIndex(idx, false)
            }
            replaceRoute(location, q)
          })
        }
        // console.log(_list)
      })
      .catch((err) => {
        console.log(err)
        if (searchId != searchInfo.searchId) return
        listInfo.error = true
        list = []
        if (targetChanged) info = null
      })
      .finally(() => {
        if (searchId != searchInfo.searchId) return
        listInfo.loading = false
      })
  }

  $effect(() => {
    if (!activeSource.val || !$query.id) return
    let page = 1
    if ($query[urlParamKeyMap.page]) {
      let p = parseInt($query[urlParamKeyMap.page])
      if (Number.isNaN(p)) p = 1
      page = p
    }
    untrack(() => {
      handleFetch(page, $query.id)
    })
  })

  $effect(() => {
    const source = activeSource.val
    if (!prefetch.val || !source || !$query.id || listInfo.loading || listInfo.error) return
    if (listInfo.page === 1) return claimTopTracks('playlist', list, 10)
    let active = true
    let release: (() => void) | undefined
    void detail(source.extensionId, source.id, $query.id, 1, listInfo.limit).promise
      .then(result => { if (active) release = claimTopTracks('playlist', result.list, 10) })
      .catch(() => {})
    return () => { active = false; release?.() }
  })

  $effect(() => {
    setLastHistory($location, { ...$query })
  })
</script>

<div class="music-list">
  {#if activeSource.val}
    <MusicList
      bind:this={musicList}
      {list}
      loading={listInfo.loading}
      error={listInfo.error}
      source="songlist"
      listinfo={{
        id: searchInfo.id,
        name: info?.name ?? searchInfo.id,
        pic: info?.img,
        desc: info?.desc,
        count: listInfo.total,
        saveable: true,
        type: 'online',
        listMeta: {
          extensionId: searchInfo.extId,
          source: searchInfo.source,
        },
      }}
      onsave={async () => {
        await saveList({
          id: searchInfo.id,
          name: info?.name ?? searchInfo.id,
          pic: info?.img,
          desc: info?.desc,
          extensionId: activeSource.val!.extensionId,
          source: activeSource.val!.id,
        })
      }}
      onsaveasgeneral={async () => {
        await saveListAsGeneral({
          id: searchInfo.id,
          name: info?.name ?? searchInfo.id,
          pic: info?.img,
          desc: info?.desc,
          extensionId: activeSource.val!.extensionId,
          source: activeSource.val!.id,
        })
      }}
      onreload={() => {
        handleFetch(...(requestParams as [number, string]))
      }}
    >
      {#snippet extraActions()}
        <Btn
          middle
          icontext
          loading={preparingDownload}
          disabled={listInfo.loading || listInfo.error || !list.length}
          onclick={handleDownloadAll}
        >
          <SvgIcon name="download" />
          {existingDownloadCol ? $t('download.sync_new') : $t('download.download_all')}
        </Btn>
      {/snippet}
    </MusicList>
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
  {:else}
    <p role="status">{$t('online.catalog.no_capability')}</p>
  {/if}
</div>

<style lang="less">
  .music-list {
    display: flex;
    flex-flow: column nowrap;
    height: 100%;
    overflow: hidden;
  }
  .pagination {
    display: flex;
    justify-content: center;
    padding: 10px 0;
  }
</style>
