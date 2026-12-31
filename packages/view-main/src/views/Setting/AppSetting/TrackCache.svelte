<script module lang="ts">
  const EMPTY_DETAIL: AnyListen.ResourceCacheDetail = {
    totalSize: 0,
    quotaBytes: 10 * 1024 * 1024 * 1024,
    audioSize: 0,
    audioCount: 0,
    legacySize: 0,
    legacyCount: 0,
    trackCount: 0,
    coverCount: 0,
    lyricCount: 0,
    commentTrackCount: 0,
    urlCount: 0,
    items: [],
  }

  let cachedSnapshot: AnyListen.ResourceCacheDetail | null = null
  let snapshotStale = false
</script>

<script lang="ts">
  import { i18n, t } from '@/plugins/i18n'
  import TitleContent from '../components/TitleContent.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { onMount } from 'svelte'
  import { clearCache, deleteResourceCacheItem, getResourceCacheDetail } from '@/shared/ipc/app'
  import { dateFormat, sizeFormate } from '@/shared'
  import { showNotify } from '@/components/apis/notify'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'
  import { clearPicCache } from '@/modules/player/store/playerRemoteAction'

  let detail = $state<AnyListen.ResourceCacheDetail>(cachedSnapshot ?? EMPTY_DETAIL)
  let loaded = $state(cachedSnapshot !== null)
  let stale = $state(snapshotStale)
  let loading = $state(false)
  let clearing = $state(false)
  let showList = $state(false)
  let filterText = $state('')
  let deletingKey = $state<string | null>(null)

  const usagePercent = $derived(
    detail.quotaBytes > 0 ? Math.min(100, Math.round((detail.totalSize / detail.quotaBytes) * 1000) / 10) : 0
  )

  const hasAnyCache = $derived(
    !loaded ||
      detail.totalSize > 0 ||
      (detail.trackCount ?? 0) > 0 ||
      (detail.lyricCount ?? 0) > 0 ||
      (detail.urlCount ?? 0) > 0
  )

  const filteredItems = $derived.by(() => {
    const q = filterText.trim().toLowerCase()
    if (!q) return detail.items
    return detail.items.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.singer.toLowerCase().includes(q) ||
        item.source.toLowerCase().includes(q) ||
        item.quality.toLowerCase().includes(q) ||
        item.key.toLowerCase().includes(q)
    )
  })

  const refreshDetail = async () => {
    if (loading) return
    loading = true
    try {
      const next = await getResourceCacheDetail()
      detail = next
      cachedSnapshot = next
      loaded = true
      stale = false
      snapshotStale = false
    } finally {
      loading = false
    }
  }

  const handleToggleList = () => {
    const nextShow = !showList
    showList = nextShow
    if (nextShow && (!loaded || stale)) {
      void refreshDetail()
    }
  }

  const handleClear = async () => {
    if (clearing) return
    const confirmed = await showSimpleConfirmModal(
      i18n.t('settings.clear_confirm', { name: i18n.t('settings.other.resource_cache') }),
      { cancelBtn: i18n.t('cancel_button_text'), confirmBtn: i18n.t('confirm_button_text') }
    )
    if (!confirmed) return
    clearing = true
    try {
      await clearCache().catch((err: Error) => {
        console.error('Clear cache error:', err)
        showNotify($t('settings.other.clear_cache_failed', { msg: err.message }))
        throw err
      })
      clearPicCache()
      const emptyAfterClear: AnyListen.ResourceCacheDetail = {
        ...EMPTY_DETAIL,
        quotaBytes: detail.quotaBytes || EMPTY_DETAIL.quotaBytes,
      }
      detail = emptyAfterClear
      cachedSnapshot = emptyAfterClear
      loaded = true
      stale = false
      snapshotStale = false
      showNotify($t('settings.other.clear_cache_success'))
    } finally {
      clearing = false
    }
  }

  const handleDeleteItem = async (item: AnyListen.ResourceCacheItem) => {
    if (item.active || deletingKey) return
    deletingKey = item.key
    try {
      await deleteResourceCacheItem(item.key)
      await refreshDetail()
    } catch (err) {
      showNotify($t('settings.other.clear_cache_failed', { msg: (err as Error).message }))
    } finally {
      deletingKey = null
    }
  }

  onMount(() => {
    const onCacheUpdated = () => {
      if (loaded) {
        stale = true
        snapshotStale = true
      }
    }
    window.addEventListener('anylisten:cache-updated', onCacheUpdated)
    return () => {
      window.removeEventListener('anylisten:cache-updated', onCacheUpdated)
    }
  })
</script>

<TitleContent name={$t('settings.other.resource_cache')} desc={$t('settings.other.resource_cache_desc')}>
  <div class="cache-card">
    <div class="cache-header">
      <div class="metrics">
        {#if loaded}
          <div class="metric">
            <span class="label">{$t('settings.other.resource_cache_label')}</span>
            <strong class="value">{sizeFormate(detail.totalSize)}</strong>
            <span class="quota">/ {sizeFormate(detail.quotaBytes)}</span>
            <span class="percent">({usagePercent}%)</span>
          </div>
          <div class="progress-track" aria-hidden="true">
            <div class="progress-fill" style:width={`${usagePercent}%`}></div>
          </div>
          <div class="sub-meta">
            <span>{$t('settings.other.resource_cache_count', { count: detail.trackCount ?? detail.audioCount })}</span>
            <span class="dot">·</span>
            <span>
              {$t('settings.other.cache_summary_stats', {
                audio: detail.audioCount,
                cover: detail.coverCount ?? 0,
                lyric: detail.lyricCount ?? 0,
                comments: detail.commentTrackCount ?? 0,
              })}
            </span>
          </div>
          {#if stale}
            <div class="stale-note">{$t('settings.other.resource_cache_stale_hint')}</div>
          {/if}
        {:else}
          <div class="lazy-hint">
            {loading ? $t('settings.other.resource_cache_loading') : $t('settings.other.resource_cache_lazy_hint')}
          </div>
        {/if}
        <div class="policy-note">{$t('settings.other.resource_cache_global_note')}</div>
        <div class="download-exempt-note">{$t('settings.other.resource_cache_download_note')}</div>
      </div>
      <div class="actions">
        <Btn min disabled={loading || clearing} onclick={() => void refreshDetail()}>
          {loading
            ? $t('settings.other.resource_cache_loading')
            : loaded
              ? $t('settings.other.resource_cache_refresh')
              : $t('settings.other.resource_cache_load')}
        </Btn>
        <Btn min disabled={clearing} onclick={handleToggleList}>
          {showList ? $t('settings.other.resource_cache_hide_list') : $t('settings.other.resource_cache_show_list')}
        </Btn>
        <Btn min disabled={clearing || !hasAnyCache} onclick={handleClear}>
          {$t('settings.other.clear_cache')}
        </Btn>
      </div>
    </div>

    {#if showList}
      <div class="cache-detail">
        {#if loading && !loaded}
          <p class="empty">{$t('settings.other.resource_cache_loading')}</p>
        {:else if detail.items.length > 0}
          <input
            type="search"
            class="cache-filter"
            bind:value={filterText}
            placeholder={$t('settings.other.resource_cache_search')}
          />
          <div class="cache-list">
            {#each filteredItems as item (item.key)}
              <div class="cache-row">
                <div class="row-info">
                  <div class="row-title">
                    <span class="name">{item.name || $t('settings.other.resource_cache_unnamed')}</span>
                    {#if item.singer}
                      <span class="singer"> - {item.singer}</span>
                    {/if}
                  </div>
                  <div class="row-meta">
                    <span class="pill" class:ready={item.hasAudio !== false}>{$t('settings.other.cache_pill_audio')}</span>
                    <span class="pill" class:ready={Boolean(item.hasCover)}>{$t('settings.other.cache_pill_cover')}</span>
                    <span class="pill" class:ready={Boolean(item.hasLyric)}>{$t('settings.other.cache_pill_lyric')}</span>
                    <span class="pill" class:ready={Boolean(item.hasComments)}>
                      {$t('settings.other.cache_pill_comments')}{item.commentCount ? ` ${item.commentCount}` : ''}
                    </span>
                    {#if item.source}
                      <span class="badge">{item.source}</span>
                    {/if}
                    {#if item.quality}
                      <span class="badge">{item.quality}</span>
                    {/if}
                    {#if item.size > 0}
                      <span class="size">{sizeFormate(item.size)}</span>
                    {/if}
                    <span class="time">{dateFormat(item.lastAccess, 'Y-M-D h:m')}</span>
                  </div>
                </div>
                <div class="row-action">
                  {#if item.active}
                    <span class="active-tag">{$t('settings.other.resource_cache_active')}</span>
                  {:else}
                    <Btn
                      min
                      disabled={deletingKey === item.key}
                      onclick={() => void handleDeleteItem(item)}
                    >
                      {$t('btn_remove')}
                    </Btn>
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        {:else}
          <p class="empty">{$t('settings.other.resource_cache_empty')}</p>
        {/if}
      </div>
    {/if}
  </div>
</TitleContent>

<style lang="less">
  .cache-card {
    display: flex;
    flex-flow: column nowrap;
    gap: 12px;
    max-width: 720px;
    padding: 14px 16px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .cache-header {
    display: flex;
    flex-flow: row wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .metrics {
    flex: 1 1 320px;
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
  }

  .metric {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 13px;
  }

  .lazy-hint {
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--journal-ink);
  }

  .stale-note {
    font-size: 11.5px;
    color: var(--journal-accent);
  }

  .label,
  .quota,
  .percent,
  .sub-meta,
  .policy-note {
    color: var(--journal-muted);
  }

  .percent {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .progress-track {
    width: 100%;
    max-width: 360px;
    height: 5px;
    background-color: var(--journal-wash);
    border-radius: 999px;
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    background-color: var(--journal-accent);
    border-radius: 999px;
    transition: width 0.25s ease;
  }

  .sub-meta {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .policy-note {
    font-size: 11.5px;
    opacity: 0.9;
  }

  .download-exempt-note {
    padding: 6px 10px;
    font-size: 12px;
    line-height: 1.45;
    color: var(--journal-ink);
    background-color: var(--journal-wash-soft);
    border: 1px solid color-mix(in srgb, var(--journal-accent) 28%, var(--journal-line));
    border-radius: var(--journal-radius-sm);
  }

  .value {
    font-weight: 600;
    color: var(--journal-ink);
    font-variant-numeric: tabular-nums;
  }

  .actions {
    display: flex;
    flex-flow: row wrap;
    gap: 8px;
  }

  .cache-detail {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--journal-line);
  }

  .cache-filter {
    width: 100%;
    padding: 6px 10px;
    font-size: 12.5px;
    color: var(--journal-ink);
    background-color: var(--journal-paper);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    outline: none;

    &:focus {
      border-color: var(--journal-accent);
    }
  }

  .cache-list {
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
    max-height: 300px;
    overflow-y: auto;
    padding-right: 4px;
  }

  .cache-row {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 10px;
    background-color: var(--journal-paper);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
  }

  .row-info {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-flow: column nowrap;
    gap: 4px;
  }

  .row-title {
    font-size: 13px;
    color: var(--journal-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .singer {
    color: var(--journal-muted);
  }

  .row-meta {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    color: var(--journal-muted);
    font-variant-numeric: tabular-nums;
  }

  .pill {
    padding: 0 5px;
    font-size: 10.5px;
    border-radius: 3px;
    border: 1px solid var(--journal-line);
    color: var(--journal-muted);
    opacity: 0.45;

    &.ready {
      opacity: 1;
      color: var(--journal-accent);
      border-color: rgba(136, 52, 73, 0.3);
      background-color: var(--journal-wash);
    }
  }

  .badge {
    padding: 0 5px;
    font-size: 11px;
    text-transform: uppercase;
    border: 1px solid var(--journal-line);
    border-radius: 3px;
    background-color: var(--journal-surface);
  }

  .active-tag {
    font-size: 11.5px;
    color: var(--journal-accent);
    white-space: nowrap;
  }

  .empty {
    margin: 4px 0;
    font-size: 12.5px;
    color: var(--journal-muted);
  }
</style>
