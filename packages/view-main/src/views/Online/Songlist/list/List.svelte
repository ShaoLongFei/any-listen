<script lang="ts">
  import { getData } from '@/modules/resource/songlist/list/actions'
  import { getData as getSortsData } from '@/modules/resource/songlist/sorts/actions'
  import { query } from '@/plugins/routes'
  import { urlParamKeyMap, type SourceType } from '../../shared.svelte'
  import { untrack } from 'svelte'
  import Songlist from './Songlist.svelte'
  import { songlistUrlParamKeyMap } from '../shared.svelte'
  import { generateId } from '@koda/common/common'

  const DEFAULT_LIST_LIMIT = 30

  let { source }: { source?: SourceType } = $props()
  let list = $state.raw<Koda.Resource.SongListItem[]>([])
  let listInfo = $state<{
    total: number
    page: number
    limit: number
    loading: boolean
    error: boolean
  }>({ total: 0, page: 1, limit: DEFAULT_LIST_LIMIT, loading: false, error: false })
  let requestParams: unknown[] = []
  let searchId = ''
  let lastFilterKey = ''
  let lastRequestKey = ''

  const handleSearch = (page: number, tag?: string, sort?: string, force = false) => {
    if (tag == null || !source) return
    const extId = source.extensionId
    const sourceId = source.id
    const resolvedSort = sort ?? ''
    const requestKey = `${extId}::${sourceId}::${tag}::${resolvedSort}::${page}`
    if (!force && requestKey === lastRequestKey && !listInfo.error) return
    lastRequestKey = requestKey

    const filterKey = `${extId}::${sourceId}::${tag}::${resolvedSort}`
    if (filterKey !== lastFilterKey) {
      lastFilterKey = filterKey
      listInfo.limit = DEFAULT_LIST_LIMIT
    }

    const _searchId = generateId()
    searchId = _searchId
    requestParams = [page, tag, resolvedSort]
    listInfo.page = page
    listInfo.error = false
    listInfo.loading = true
    const { promise, total } = getData(extId, sourceId, tag, resolvedSort, page, listInfo.limit)
    listInfo.total = total
    void promise
      .then(({ list: _list, total, limit, page }) => {
        if (_searchId != searchId) return
        if (listInfo.total !== total) listInfo.total = total
        if (limit > 0 && listInfo.limit !== limit) listInfo.limit = limit
        if (listInfo.page !== page) listInfo.page = page
        listInfo.error = false
        list = _list
      })
      .catch((err) => {
        console.log(err)
        if (_searchId != searchId) return
        listInfo.error = true
        listInfo.total = 0
        list = []
      })
      .finally(() => {
        if (_searchId != searchId) return
        listInfo.loading = false
      })
  }

  $effect(() => {
    if (!source) return
    const activeSource = source
    let page = 1
    if ($query[urlParamKeyMap.page]) {
      let p = parseInt($query[urlParamKeyMap.page])
      if (Number.isNaN(p) || p < 1) p = 1
      page = p
    }
    const tag = $query[songlistUrlParamKeyMap.tag] || ''
    const sort = $query[songlistUrlParamKeyMap.sort]
    let cancelled = false

    untrack(() => {
      if (sort) {
        handleSearch(page, tag, sort)
        return
      }
      // Wait for default sort from shared sortsCache (deduped with Sorts.svelte) so source switches do not double-fetch with sort="".
      listInfo.error = false
      listInfo.loading = true
      void getSortsData(activeSource.extensionId, activeSource.id)
        .then((sorts) => {
          if (cancelled) return
          const defaultSort = sorts[0]?.id ?? ''
          handleSearch(page, tag, defaultSort)
        })
        .catch(() => {
          if (cancelled) return
          handleSearch(page, tag, '')
        })
    })

    return () => {
      cancelled = true
    }
  })
</script>

{#if source}
  <Songlist
    {source}
    sId={source.sId}
    {list}
    {listInfo}
    onreload={() => {
      handleSearch(...(requestParams as [number, string, string]), true)
    }}
  />
{/if}
