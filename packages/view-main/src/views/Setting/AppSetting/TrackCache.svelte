<script module lang="ts">
  const SNAPSHOT_STORAGE_KEY = 'any-listen.resource-cache-snapshot.v1'
  const DEFAULT_QUOTA_BYTES = 10 * 1024 * 1024 * 1024

  interface PersistedCacheSummary {
    totalSize: number
    quotaBytes: number
    audioSize: number
    audioCount: number
    legacySize: number
    legacyCount: number
    trackCount: number
    coverCount: number
    lyricCount: number
    commentTrackCount: number
    urlCount: number
    updatedAt: number
  }

  const EMPTY_DETAIL: Koda.ResourceCacheDetail = {
    totalSize: 0,
    quotaBytes: DEFAULT_QUOTA_BYTES,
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

  const safeNum = (val: unknown, fallback = 0): number =>
    typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : fallback

  const loadPersistedSummary = (): PersistedCacheSummary | null => {
    try {
      const raw = localStorage.getItem(SNAPSHOT_STORAGE_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as Record<string, unknown>
      if (!parsed || typeof parsed !== 'object') return null
      return {
        totalSize: safeNum(parsed.totalSize),
        quotaBytes: safeNum(parsed.quotaBytes, DEFAULT_QUOTA_BYTES) || DEFAULT_QUOTA_BYTES,
        audioSize: safeNum(parsed.audioSize),
        audioCount: safeNum(parsed.audioCount),
        legacySize: safeNum(parsed.legacySize),
        legacyCount: safeNum(parsed.legacyCount),
        trackCount: safeNum(parsed.trackCount),
        coverCount: safeNum(parsed.coverCount),
        lyricCount: safeNum(parsed.lyricCount),
        commentTrackCount: safeNum(parsed.commentTrackCount),
        urlCount: safeNum(parsed.urlCount),
        updatedAt: safeNum(parsed.updatedAt),
      }
    } catch {
      return null
    }
  }

  const savePersistedSummary = (detail: Koda.ResourceCacheDetail, updatedAt: number): void => {
    try {
      const payload: PersistedCacheSummary = {
        totalSize: detail.totalSize,
        quotaBytes: detail.quotaBytes || DEFAULT_QUOTA_BYTES,
        audioSize: detail.audioSize,
        audioCount: detail.audioCount,
        legacySize: detail.legacySize,
        legacyCount: detail.legacyCount,
        trackCount: detail.trackCount ?? detail.audioCount,
        coverCount: detail.coverCount ?? 0,
        lyricCount: detail.lyricCount ?? 0,
        commentTrackCount: detail.commentTrackCount ?? 0,
        urlCount: detail.urlCount ?? 0,
        updatedAt,
      }
      localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(payload))
    } catch {
      // Ignore storage quota or private-mode errors
    }
  }

  let memoryDetail: Koda.ResourceCacheDetail | null = null
  let memoryUpdatedAt: number | null = null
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

  const persistedInitial = memoryDetail ? null : loadPersistedSummary()

  let detail = $state<Koda.ResourceCacheDetail>(
    memoryDetail ??
      (persistedInitial
        ? {
            ...EMPTY_DETAIL,
            ...persistedInitial,
            items: [],
          }
        : EMPTY_DETAIL)
  )
  let hasSnapshot = $state(memoryDetail !== null || persistedInitial !== null)
  let hasItemsLoaded = $state(memoryDetail !== null)
  let lastUpdatedAt = $state<number | null>(memoryUpdatedAt ?? persistedInitial?.updatedAt ?? null)
  let scanning = $state(false)
  let clearing = $state(false)
  let showList = $state(false)
  let filterText = $state('')
  let deletingKey = $state<string | null>(null)

  const DONUT_RADIUS = 45
  const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS

  const quotaBytes = $derived(detail.quotaBytes > 0 ? detail.quotaBytes : DEFAULT_QUOTA_BYTES)
  const totalUsedBytes = $derived(Math.max(0, detail.totalSize))
  const audioBytes = $derived(Math.max(0, detail.audioSize))
  const otherBytes = $derived(Math.max(0, totalUsedBytes - audioBytes))
  const remainingBytes = $derived(Math.max(0, quotaBytes - totalUsedBytes))

  const usagePercent = $derived(
    quotaBytes > 0 ? Math.min(100, Math.round((totalUsedBytes / quotaBytes) * 1000) / 10) : 0
  )

  const formatBytesShort = (bytes: number): string => {
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)}G`
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}M`
    if (bytes >= 1024) return `${Math.round(bytes / 1024)}K`
    return `${bytes}B`
  }

  // Compute donut ring arc segments relative to quota (matching mobile _StorageDonutPainter)
  const chartSegments = $derived.by(() => {
    const q = quotaBytes
    if (q <= 0 || (totalUsedBytes <= 0 && (detail.lyricCount ?? 0) <= 0 && (detail.commentTrackCount ?? 0) <= 0)) {
      return {
        audioDash: 0,
        audioOffset: 0,
        otherDash: 0,
        otherOffset: 0,
        metaDash: 0,
        metaOffset: 0,
        audioPct: 0,
        otherPct: 0,
        metaPct: 0,
        remPct: 100,
      }
    }

    const rawAudioFrac = Math.min(1, audioBytes / q)
    const rawOtherFrac = Math.min(Math.max(0, 1 - rawAudioFrac), otherBytes / q)
    const hasMeta = (detail.lyricCount ?? 0) > 0 || (detail.commentTrackCount ?? 0) > 0

    // Guarantee subtle visibility for tiny non-zero segments just like mobile _StackedQuotaBar
    let audioFrac = audioBytes > 0 ? Math.max(0.015, rawAudioFrac) : 0
    let otherFrac = otherBytes > 0 ? Math.max(0.012, rawOtherFrac) : 0
    let metaFrac = hasMeta ? 0.015 : 0

    const sum = audioFrac + otherFrac + metaFrac
    if (sum > 1) {
      audioFrac /= sum
      otherFrac /= sum
      metaFrac /= sum
    }

    const c = DONUT_CIRCUMFERENCE
    const audioDash = audioFrac * c
    const otherDash = otherFrac * c
    const metaDash = metaFrac * c

    return {
      audioDash,
      audioOffset: 0,
      otherDash,
      otherOffset: -audioDash,
      metaDash,
      metaOffset: -(audioDash + otherDash),
      audioPct: audioFrac * 100,
      otherPct: otherFrac * 100,
      metaPct: metaFrac * 100,
      remPct: Math.max(0, (1 - (audioFrac + otherFrac + metaFrac)) * 100),
    }
  })

  const hasAnyCache = $derived(
    !hasSnapshot ||
      totalUsedBytes > 0 ||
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
    if (scanning) return
    scanning = true
    try {
      const next = await getResourceCacheDetail()
      const now = Date.now()
      detail = next
      memoryDetail = next
      memoryUpdatedAt = now
      lastUpdatedAt = now
      hasSnapshot = true
      hasItemsLoaded = true
      savePersistedSummary(next, now)
    } catch (err) {
      console.error('Refresh resource cache detail error:', err)
    } finally {
      scanning = false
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
      let failed = false
      await clearCache().catch((err: Error) => {
        failed = true
        console.error('Clear cache error:', err)
        showNotify($t('settings.other.clear_cache_failed', { msg: err.message }))
      })
      if (failed) return
      clearPicCache()
      const now = Date.now()
      const emptyAfterClear: Koda.ResourceCacheDetail = {
        ...EMPTY_DETAIL,
        quotaBytes,
      }
      detail = emptyAfterClear
      memoryDetail = emptyAfterClear
      memoryUpdatedAt = now
      lastUpdatedAt = now
      hasSnapshot = true
      hasItemsLoaded = true
      savePersistedSummary(emptyAfterClear, now)
      showNotify($t('settings.other.clear_cache_success'))
    } finally {
      clearing = false
    }
  }

  const handleDeleteItem = async (item: Koda.ResourceCacheItem) => {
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
    // Stale-while-revalidate: immediately render the persisted last snapshot,
    // while running a fresh background scan on open to smoothly update the chart.
    void refreshDetail()
  })
</script>

<TitleContent name={$t('settings.other.resource_cache')} desc={$t('settings.other.resource_cache_desc')}>
  <div class="cache-card">
    <div class="status-bar">
      <div class="status-left">
        <span class="quota-caption">
          {$t('settings.other.resource_cache_count', { count: detail.trackCount ?? detail.audioCount })}
          · {usagePercent}% / {sizeFormate(quotaBytes)}
        </span>
        {#if scanning}
          <span class="sync-pill" role="status" aria-live="polite">
            <span class="sync-spinner" aria-hidden="true"></span>
            {$t('settings.other.resource_cache_scanning')}
          </span>
        {:else if lastUpdatedAt}
          <span class="updated-at">
            {$t('settings.other.resource_cache_updated_at', { time: dateFormat(lastUpdatedAt, 'Y-M-D h:m') })}
          </span>
        {/if}
      </div>
      <div class="actions">
        <Btn min disabled={scanning || clearing} onclick={() => void refreshDetail()}>
          {$t('settings.other.resource_cache_refresh')}
        </Btn>
        <Btn min disabled={clearing} onclick={() => { showList = !showList }}>
          {showList ? $t('settings.other.resource_cache_hide_list') : $t('settings.other.resource_cache_show_list')}
        </Btn>
        <Btn min disabled={clearing || !hasAnyCache} onclick={handleClear}>
          {$t('settings.other.clear_cache')}
        </Btn>
      </div>
    </div>

    <div class="visual-row">
      <div class="donut-wrap" aria-label={`${sizeFormate(totalUsedBytes)} / ${sizeFormate(quotaBytes)}`}>
        <svg class="donut-svg" viewBox="0 0 112 112" width="112" height="112" aria-hidden="true">
          <g transform="rotate(-90 56 56)">
            <circle
              cx="56"
              cy="56"
              r={DONUT_RADIUS}
              fill="none"
              stroke="var(--journal-wash-soft)"
              stroke-width="11"
            />
            {#if chartSegments.audioDash > 0}
              <circle
                class="donut-seg"
                cx="56"
                cy="56"
                r={DONUT_RADIUS}
                fill="none"
                stroke="var(--journal-accent)"
                stroke-width="11"
                stroke-dasharray={`${chartSegments.audioDash} ${DONUT_CIRCUMFERENCE}`}
                stroke-dashoffset={chartSegments.audioOffset}
              />
            {/if}
            {#if chartSegments.otherDash > 0}
              <circle
                class="donut-seg"
                cx="56"
                cy="56"
                r={DONUT_RADIUS}
                fill="none"
                stroke="var(--journal-success)"
                stroke-width="11"
                stroke-dasharray={`${chartSegments.otherDash} ${DONUT_CIRCUMFERENCE}`}
                stroke-dashoffset={chartSegments.otherOffset}
              />
            {/if}
            {#if chartSegments.metaDash > 0}
              <circle
                class="donut-seg"
                cx="56"
                cy="56"
                r={DONUT_RADIUS}
                fill="none"
                stroke="var(--journal-warning)"
                stroke-width="11"
                stroke-dasharray={`${chartSegments.metaDash} ${DONUT_CIRCUMFERENCE}`}
                stroke-dashoffset={chartSegments.metaOffset}
              />
            {/if}
          </g>
        </svg>
        <div class="donut-center">
          <strong class="donut-value">{hasSnapshot ? formatBytesShort(totalUsedBytes) : '—'}</strong>
          <span class="donut-label">{$t('settings.other.resource_cache_used_short')}</span>
        </div>
      </div>

      <div class="legend-list">
        <div class="legend-item">
          <span class="legend-dot audio"></span>
          <span class="legend-label">
            {$t('settings.other.resource_cache_legend_audio', { count: detail.audioCount })}
          </span>
          <span class="legend-val">{sizeFormate(audioBytes)}</span>
        </div>
        <div class="legend-item">
          <span class="legend-dot other"></span>
          <span class="legend-label">{$t('settings.other.resource_cache_legend_other')}</span>
          <span class="legend-val">
            {otherBytes > 0
              ? sizeFormate(otherBytes)
              : $t('settings.other.resource_cache_cover_value', { count: detail.coverCount ?? 0 })}
          </span>
        </div>
        <div class="legend-item">
          <span class="legend-dot meta"></span>
          <span class="legend-label">{$t('settings.other.resource_cache_legend_meta')}</span>
          <span class="legend-val">
            {$t('settings.other.resource_cache_meta_value', {
              lyric: detail.lyricCount ?? 0,
              comments: detail.commentTrackCount ?? 0,
            })}
          </span>
        </div>
        <div class="legend-item">
          <span class="legend-dot remaining"></span>
          <span class="legend-label">{$t('settings.other.resource_cache_legend_remaining')}</span>
          <span class="legend-val">{sizeFormate(remainingBytes)}</span>
        </div>
      </div>
    </div>

    <div class="stacked-bar" aria-hidden="true">
      {#if chartSegments.audioPct > 0}
        <div class="bar-seg audio" style:width={`${chartSegments.audioPct}%`}></div>
      {/if}
      {#if chartSegments.otherPct > 0}
        <div class="bar-seg other" style:width={`${chartSegments.otherPct}%`}></div>
      {/if}
      {#if chartSegments.metaPct > 0}
        <div class="bar-seg meta" style:width={`${chartSegments.metaPct}%`}></div>
      {/if}
      <div class="bar-seg remaining" style:width={`${chartSegments.remPct}%`}></div>
    </div>

    <div class="notes">
      <div class="policy-note">{$t('settings.other.resource_cache_global_note')}</div>
      <div class="download-exempt-note">{$t('settings.other.resource_cache_download_note')}</div>
    </div>

    {#if showList}
      <div class="cache-detail">
        {#if !hasItemsLoaded && scanning}
          <p class="empty">{$t('settings.other.resource_cache_scanning')}</p>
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
    gap: 14px;
    width: 100%;
    padding: 16px 18px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-sm);
  }

  .status-bar {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .status-left {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .quota-caption {
    font-size: 12.5px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--journal-ink);
  }

  .updated-at {
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
  }

  .sync-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    font-size: 11.5px;
    color: var(--journal-accent);
    background-color: var(--journal-wash-soft);
    border: 1px solid color-mix(in srgb, var(--journal-accent) 24%, var(--journal-line));
    border-radius: 999px;
  }

  .sync-spinner {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 1.5px solid color-mix(in srgb, var(--journal-accent) 25%, transparent);
    border-top-color: var(--journal-accent);
    animation: cache-spin 0.8s linear infinite;
  }

  @keyframes cache-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .visual-row {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    gap: 20px;
  }

  .donut-wrap {
    position: relative;
    flex: none;
    width: 112px;
    height: 112px;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .donut-svg {
    display: block;
    width: 112px;
    height: 112px;
  }

  .donut-seg {
    transition:
      stroke-dasharray 0.45s ease,
      stroke-dashoffset 0.45s ease;
  }

  .donut-center {
    position: absolute;
    inset: 0;
    display: flex;
    flex-flow: column nowrap;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .donut-value {
    font-family: var(--journal-mono);
    font-size: 14px;
    font-weight: 700;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    color: var(--journal-ink);
  }

  .donut-label {
    margin-top: 2px;
    font-size: 11px;
    color: var(--journal-muted);
  }

  .legend-list {
    flex: 1 1 240px;
    display: flex;
    flex-flow: column nowrap;
    gap: 9px;
    min-width: 0;
  }

  .legend-item {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    line-height: 1.3;
  }

  .legend-dot {
    flex: none;
    width: 9px;
    height: 9px;
    border-radius: 2.5px;

    &.audio {
      background-color: var(--journal-accent);
    }
    &.other {
      background-color: var(--journal-success);
    }
    &.meta {
      background-color: var(--journal-warning);
    }
    &.remaining {
      background-color: var(--journal-line);
    }
  }

  .legend-label {
    flex: 1;
    min-width: 0;
    color: var(--journal-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .legend-val {
    flex: none;
    font-family: var(--journal-mono);
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--journal-ink);
  }

  .stacked-bar {
    display: flex;
    width: 100%;
    height: 8px;
    border-radius: 5px;
    overflow: hidden;
    background-color: var(--journal-wash-soft);
  }

  .bar-seg {
    height: 100%;
    transition: width 0.45s ease;

    &.audio {
      background-color: var(--journal-accent);
    }
    &.other {
      background-color: var(--journal-success);
    }
    &.meta {
      background-color: var(--journal-warning);
    }
    &.remaining {
      background-color: var(--journal-wash-soft);
    }
  }

  .notes {
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
  }

  .policy-note {
    font-size: 11.5px;
    color: var(--journal-muted);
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
      border-color: color-mix(in srgb, var(--journal-accent) 30%, transparent);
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

  @media (prefers-reduced-motion: reduce) {
    .sync-spinner {
      animation: none;
    }
    .donut-seg,
    .bar-seg {
      transition: none;
    }
  }
</style>
