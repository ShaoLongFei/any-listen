<script lang="ts">
  import { normalizeCoverUrl } from '@koda/common/coverUrl'
  import { encodeSearchOriginListId } from '@/modules/player/store/queueOrigin'
  import {
    aggregateSearchResults,
    formatQualityBadge,
    getPlatformShortLabel,
    type AggregatedTrackGroup,
    type AggregatedVariant,
    type PlatformSearchBatch,
  } from '@koda/common/searchAggregator'
  import { untrack } from 'svelte'
  import { slide } from 'svelte/transition'

  import { showMusicAddModal } from '@/components/apis/musicAddModal'
  import Badge from '@/components/base/Badge.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import MusicHeartBtn from '@/components/common/MusicHeartBtn.svelte'
  import { openSingleDownloadModal } from '@/modules/download/actions'
  import { extT } from '@/modules/extension/i18n'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
  import { addPlayLaterMusic, getMusicPicDelay, playOnlineList } from '@/modules/player/store/actions'
  import { search } from '@/modules/resource/search/music/actions'
  import { t } from '@/plugins/i18n'
  import { query } from '@/plugins/routes'

  import { latestRequest, resultState } from '../../catalog'
  import { urlParamKeyMap, type SourceType } from '../../shared.svelte'
  import ResultNotice from '../ResultNotice.svelte'

  const PER_PLATFORM_LIMIT = 20
  const PLATFORM_TIMEOUT_MS = 10_000

  let { sources }: { sources: SourceType[] } = $props()

  let groups = $state.raw<AggregatedTrackGroup[]>([])
  let listId = $state('search_aggregated')
  let loading = $state(false)
  let error = $state(false)
  let succeededCount = $state(0)
  let failedCount = $state(0)
  let expandedKey = $state<string | null>(null)
  let resolvedCovers = $state<Record<string, string>>({})
  const coverHydratingKeys = new Set<string>()
  const coverCancelers: Array<() => void> = []

  const clearCoverHydrations = () => {
    for (const cancel of coverCancelers) cancel()
    coverCancelers.length = 0
    coverHydratingKeys.clear()
    resolvedCovers = {}
  }

  const getGroupCoverCandidates = (group: AggregatedTrackGroup): string[] => {
    const urls: string[] = []
    const seen = new Set<string>()
    const push = (raw: string | null | undefined) => {
      const normalized = normalizeCoverUrl(raw)
      if (!normalized || seen.has(normalized)) return
      seen.add(normalized)
      urls.push(normalized)
    }
    push(resolvedCovers[group.groupKey])
    push(group.canonical.meta.picUrl)
    for (const variant of group.variants) {
      push(variant.meta.picUrl)
    }
    return urls
  }

  const hydrateGroupCover = (group: AggregatedTrackGroup, forceRefresh: boolean) => {
    const trackKey = `${group.groupKey}:${forceRefresh ? 'refresh' : 'init'}`
    if (coverHydratingKeys.has(trackKey)) return
    coverHydratingKeys.add(trackKey)
    const cancel = getMusicPicDelay(
      { musicInfo: group.canonical, listId, source: 'search', isRefresh: forceRefresh },
      (url) => {
        const normalized = normalizeCoverUrl(url)
        if (!normalized) return
        resolvedCovers = { ...resolvedCovers, [group.groupKey]: normalized }
      }
    )
    if (cancel) coverCancelers.push(cancel)
  }

  $effect(() => {
    const currentGroups = groups
    untrack(() => {
      for (const group of currentGroups) {
        if (getGroupCoverCandidates(group).length === 0) {
          hydrateGroupCover(group, false)
        }
      }
    })
    return () => {
      for (const cancel of coverCancelers) cancel()
      coverCancelers.length = 0
    }
  })

  const beginRequest = latestRequest()
  const keyword = $derived(($query[urlParamKeyMap.query] || '').trim())
  const status = $derived(resultState(keyword, loading, error, groups.length))

  const sourceById = $derived.by(() => {
    const map = new Map<string, SourceType>()
    for (const s of sources) {
      if (!map.has(s.id)) map.set(s.id, s)
    }
    return map
  })

  const platformLabel = (platformId: string): string => {
    const src = sourceById.get(platformId)
    const fallback = src ? $extT(src.extensionId, src.name) : platformId
    return getPlatformShortLabel(platformId, fallback)
  }

  const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Search timeout')), timeoutMs)
      promise.then(
        (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        (err) => {
          clearTimeout(timer)
          reject(err)
        }
      )
    })
  }

  const runAggregatedSearch = (text: string) => {
    const trimmed = text.trim()
    clearCoverHydrations()
    if (!trimmed || !sources.length) {
      groups = []
      loading = false
      error = false
      succeededCount = 0
      failedCount = 0
      return
    }

    const current = beginRequest()
    const nextListId = encodeSearchOriginListId({
      extId: '',
      source: 'all',
      text: trimmed,
      page: 1,
    })
    listId = nextListId
    loading = true
    error = false
    groups = []
    expandedKey = null
    succeededCount = 0
    failedCount = 0

    const tasks = sources.map(async (src): Promise<PlatformSearchBatch> => {
      const { promise } = search(src.extensionId, src.id, trimmed, '', 1, PER_PLATFORM_LIMIT)
      const result = await withTimeout(promise, PLATFORM_TIMEOUT_MS)
      return {
        source: src.id,
        extensionId: src.extensionId,
        list: result.list ?? [],
      }
    })

    void Promise.allSettled(tasks).then((outcomes) => {
      if (!current()) return
      const batches: PlatformSearchBatch[] = []
      let ok = 0
      let fail = 0
      for (const outcome of outcomes) {
        if (outcome.status === 'fulfilled') {
          ok += 1
          if (outcome.value.list.length > 0) {
            batches.push(outcome.value)
          }
        } else {
          fail += 1
        }
      }
      succeededCount = ok
      failedCount = fail
      if (ok === 0 && fail > 0) {
        error = true
        groups = []
      } else {
        error = false
        groups = aggregateSearchResults(batches)
      }
      loading = false
    })
  }

  const resolveExtensionId = (track: Koda.Music.MusicInfoOnline, fallbackExtId?: string): string => {
    if (fallbackExtId) return fallbackExtId
    return sourceById.get(track.meta.source)?.extensionId ?? sources[0]?.extensionId ?? ''
  }

  const playGroupCanonical = (groupIndex: number) => {
    const group = groups[groupIndex]
    if (!group) return
    const tracks = groups.map((g) => g.canonical)
    const primary = group.variantDetails[0]
    void playOnlineList(
      listId,
      tracks,
      groupIndex,
      'search',
      {
        extensionId: resolveExtensionId(group.canonical, primary?.extensionId),
        source: group.canonical.meta.source,
        query: keyword,
        page: 1,
      },
      false
    )
  }

  const playSpecificVariant = (groupIndex: number, variant: AggregatedVariant) => {
    const tracks = groups.map((g, idx) => (idx === groupIndex ? variant.track : g.canonical))
    void playOnlineList(
      listId,
      tracks,
      groupIndex,
      'search',
      {
        extensionId: resolveExtensionId(variant.track, variant.extensionId),
        source: variant.source,
        query: keyword,
        page: 1,
      },
      false
    )
  }

  const toggleExpand = (groupKey: string) => {
    expandedKey = expandedKey === groupKey ? null : groupKey
  }

  const variantSizeLabel = (variant: AggregatedVariant): string | null => {
    const q = variant.bestQuality
    if (!q) return null
    const size = variant.track.meta.qualitys?.[q]?.sizeStr
    return size && size.trim() ? size.trim() : null
  }

  $effect(() => {
    const text = keyword
    const srcCount = sources.length
    if (text && srcCount > 0) {
      untrack(() => runAggregatedSearch(text))
    }
    return () => {
      beginRequest()
    }
  })
</script>

<div class="aggregated-list">
  {#if status !== 'ready'}
    <ResultNotice state={status} onretry={() => runAggregatedSearch(keyword)} />
  {:else}
    <div class="summary-bar">
      <div class="summary-meta">
        <span class="summary-text">
          {$t('online.search.aggregated_summary', {
            count: groups.length,
            platforms: succeededCount,
          })}
        </span>
        {#if failedCount > 0}
          <span class="summary-partial">
            {$t('online.search.aggregated_partial', { failed: failedCount })}
          </span>
        {/if}
      </div>
      <div class="summary-actions">
        <button type="button" class="play-all-btn" onclick={() => playGroupCanonical(0)}>
          <SvgIcon name="play" />
          <span>{$t('play_all')}</span>
        </button>
      </div>
    </div>

    <div class="cards-scroll" role="list">
      {#each groups as group, idx (group.groupKey)}
        {@const canonical = group.canonical}
        {@const qualityBadge = formatQualityBadge(group.bestQuality)}
        {@const isExpanded = expandedKey === group.groupKey}
        {@const isPlaying =
          $playMusicInfo?.musicInfo != null &&
          group.variants.some((v) => v.id === $playMusicInfo.musicInfo.id)}
        {@const coverCandidates = getGroupCoverCandidates(group)}
        <article class="song-card" class:playing={isPlaying} class:expanded={isExpanded} role="listitem">
          <div
            class="card-main"
            role="button"
            tabindex="0"
            ondblclick={() => playGroupCanonical(idx)}
            onclick={() => toggleExpand(group.groupKey)}
            onkeydown={(evt) => {
              if (evt.key === 'Enter') {
                evt.preventDefault()
                playGroupCanonical(idx)
              }
            }}
          >
            <div class="card-index">{String(idx + 1).padStart(2, '0')}</div>
            <div class="card-cover">
              <Image
                src={coverCandidates[0] ?? null}
                fallbackSrcs={coverCandidates.slice(1)}
                alt={canonical.name}
                onerror={() => hydrateGroupCover(group, true)}
              />
              {#if isPlaying}
                <div class="playing-dot" aria-hidden="true">
                  <SvgIcon name="play" />
                </div>
              {/if}
            </div>

            <div class="card-info">
              <div class="title-row">
                <span class="song-title" title={canonical.name}>{canonical.name}</span>
                {#if qualityBadge}
                  <Badge label={qualityBadge} type="tertiary" />
                {/if}
              </div>
              <div class="subtitle-row">
                <span class="song-artist" title={canonical.singer}>{canonical.singer}</span>
                {#if canonical.meta.albumName}
                  <span class="dot" aria-hidden="true">·</span>
                  <span class="song-album" title={canonical.meta.albumName}>{canonical.meta.albumName}</span>
                {/if}
                {#if canonical.interval}
                  <span class="dot" aria-hidden="true">·</span>
                  <span class="song-duration">{canonical.interval}</span>
                {/if}
              </div>
              <div class="platform-pills">
                {#each group.platforms as platformId (platformId)}
                  <Badge label={platformLabel(platformId)} type="primary" />
                {/each}
              </div>
            </div>

            <div class="card-actions">
              <Btn
                min
                icon
                aria-label={$t('player__play')}
                onclick={(evt) => {
                  evt.stopPropagation()
                  playGroupCanonical(idx)
                }}
              >
                <SvgIcon name="play" />
              </Btn>
              <MusicHeartBtn musicinfo={canonical} min />
              <Btn
                min
                icon
                aria-label={$t('online.search.add_variant')}
                onclick={(evt) => {
                  evt.stopPropagation()
                  void showMusicAddModal(false, listId, [canonical])
                }}
              >
                <SvgIcon name="plus" />
              </Btn>
              <Btn
                min
                icon
                aria-label={$t('user_list_music_menu__download')}
                onclick={(evt) => {
                  evt.stopPropagation()
                  openSingleDownloadModal([canonical])
                }}
              >
                <SvgIcon name="download" />
              </Btn>
              <button
                type="button"
                class="variants-toggle"
                aria-expanded={isExpanded}
                aria-label={isExpanded
                  ? $t('online.search.variants_collapse')
                  : $t('online.search.variants_expand')}
                onclick={(evt) => {
                  evt.stopPropagation()
                  toggleExpand(group.groupKey)
                }}
              >
                <span>
                  {group.variants.length > 1
                    ? $t('online.search.variants_count', { count: group.variants.length })
                    : $t('online.search.variant_single')}
                </span>
                <span class="chevron" class:open={isExpanded} aria-hidden="true">▾</span>
              </button>
            </div>
          </div>

          {#if isExpanded}
            <div class="variant-drawer" transition:slide={{ duration: 160 }}>
              {#each group.variantDetails as variant, vIdx (`${variant.source}:${variant.track.id}:${vIdx}`)}
                {@const vQuality = formatQualityBadge(variant.bestQuality)}
                {@const vSize = variantSizeLabel(variant)}
                {@const isVariantPlaying = $playMusicInfo?.musicInfo?.id === variant.track.id}
                <div class="variant-row" class:active={isVariantPlaying}>
                  <div class="variant-badges">
                    <Badge label={platformLabel(variant.source)} type={vIdx === 0 ? 'primary' : 'secondary'} />
                    {#if vIdx === 0}
                      <Badge label={$t('online.search.recommended_variant')} type="tertiary" />
                    {/if}
                    {#if vQuality}
                      <Badge label={vQuality} type="secondary" />
                    {/if}
                  </div>
                  <div class="variant-meta">
                    <span class="variant-name" title={variant.track.name}>{variant.track.name}</span>
                    <span class="variant-sub">
                      {variant.track.singer}
                      {#if variant.track.meta.albumName}
                        · {variant.track.meta.albumName}
                      {/if}
                      {#if variant.track.interval}
                        · {variant.track.interval}
                      {/if}
                      {#if vSize}
                        · {vSize}
                      {/if}
                    </span>
                  </div>
                  <div class="variant-actions">
                    <button
                      type="button"
                      class="variant-action-btn primary"
                      aria-label={$t('online.search.play_variant')}
                      onclick={() => playSpecificVariant(idx, variant)}
                    >
                      <SvgIcon name="play" />
                      <span>{$t('online.search.play_variant')}</span>
                    </button>
                    <button
                      type="button"
                      class="variant-action-btn"
                      aria-label={$t('online.search.play_later_variant')}
                      onclick={() => void addPlayLaterMusic([variant.track], listId, 'search')}
                    >
                      {$t('online.search.play_later_variant')}
                    </button>
                    <button
                      type="button"
                      class="variant-action-btn"
                      aria-label={$t('online.search.add_variant')}
                      onclick={() => void showMusicAddModal(false, listId, [variant.track])}
                    >
                      {$t('online.search.add_variant')}
                    </button>
                    <button
                      type="button"
                      class="variant-action-btn"
                      aria-label={$t('online.search.download_variant')}
                      onclick={() => openSingleDownloadModal([variant.track])}
                    >
                      {$t('user_list_music_menu__download')}
                    </button>
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        </article>
      {/each}
    </div>
  {/if}
</div>

<style lang="less">
  .aggregated-list {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--journal-paper);
  }

  .summary-bar {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    padding: 8px clamp(14px, 2.5vw, 28px);
    border-bottom: 1px solid var(--journal-line);
    background: var(--journal-side);
    font-size: 12.5px;
    color: var(--journal-muted);
  }

  .summary-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 6px;
  }

  .summary-text {
    font-weight: 500;
    color: var(--journal-ink);
  }

  .summary-partial {
    color: var(--journal-muted);
  }

  .play-all-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    padding: 4px 12px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--journal-accent-ink);
    background: var(--journal-accent);
    border: 1px solid transparent;
    border-radius: 999px;
    cursor: pointer;
    transition: background-color 0.15s ease;

    :global(svg) {
      width: 12px;
      height: 12px;
    }

    &:hover {
      background: var(--journal-accent-hover);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .cards-scroll {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
    overflow-y: auto;
    padding: 12px clamp(14px, 2.5vw, 28px) 24px;
  }

  .song-card {
    flex: none;
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    background: var(--journal-surface);
    overflow: hidden;
    transition:
      border-color 0.16s ease,
      box-shadow 0.16s ease;

    &:hover {
      border-color: var(--journal-line-strong);
      box-shadow: var(--journal-shadow-sm);
    }

    &.playing {
      border-color: color-mix(in srgb, var(--journal-accent) 48%, var(--journal-line));
      background: color-mix(in srgb, var(--journal-wash-soft) 55%, var(--journal-surface));
    }
  }

  .card-main {
    display: grid;
    grid-template-columns: 26px 46px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    padding: 10px 14px;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -2px;
    }
  }

  .card-index {
    font-family: var(--journal-mono);
    font-size: 12px;
    color: var(--journal-muted);
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .card-cover {
    position: relative;
    width: 46px;
    height: 46px;
    border-radius: var(--journal-radius-sm);
    overflow: hidden;
    background: var(--journal-side);
    border: 1px solid var(--journal-line);
    flex: none;

    :global(.pic) {
      border: none;
      border-radius: 0;
    }
  }

  .playing-dot {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.36);
    color: #fff;

    :global(svg) {
      width: 16px;
      height: 16px;
    }
  }

  .card-info {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .title-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .song-title {
    font-size: 14.5px;
    font-weight: 600;
    color: var(--journal-ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .subtitle-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    font-size: 12.5px;
    color: var(--journal-muted);
  }

  .song-artist,
  .song-album {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .song-duration {
    flex: none;
    font-family: var(--journal-mono);
    font-variant-numeric: tabular-nums;
  }

  .dot {
    flex: none;
    opacity: 0.6;
  }

  .platform-pills {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    margin-top: 1px;
  }

  .card-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
  }

  .variants-toggle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 28px;
    margin-left: 4px;
    padding: 3px 10px;
    font-size: 12px;
    font-weight: 500;
    color: var(--journal-muted);
    background: var(--journal-side);
    border: 1px solid var(--journal-line);
    border-radius: 999px;
    cursor: pointer;
    white-space: nowrap;
    transition:
      color 0.15s ease,
      border-color 0.15s ease,
      background-color 0.15s ease;

    &:hover {
      color: var(--journal-ink);
      border-color: var(--journal-line-strong);
      background: var(--journal-wash-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }

  .chevron {
    display: inline-block;
    transition: transform 0.16s ease;

    &.open {
      transform: rotate(180deg);
    }
  }

  .variant-drawer {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--journal-line);
    background: var(--journal-side);
  }

  .variant-row {
    display: grid;
    flex: none;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 10px 12px;
    padding: 8px 14px 8px 52px;
    border-bottom: 1px solid color-mix(in srgb, var(--journal-line) 70%, transparent);

    &:last-child {
      border-bottom: none;
    }

    &.active {
      background: var(--journal-wash-soft);
    }
  }

  .variant-badges {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex: none;
  }

  .variant-meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
    gap: 2px;
  }

  .variant-name {
    font-size: 13px;
    font-weight: 500;
    color: var(--journal-ink);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .variant-sub {
    font-size: 11.5px;
    color: var(--journal-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .variant-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    flex: none;
  }

  .variant-action-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 26px;
    padding: 2px 9px;
    font-size: 12px;
    font-weight: 500;
    color: var(--journal-ink);
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    white-space: nowrap;
    transition:
      background-color 0.15s ease,
      border-color 0.15s ease,
      color 0.15s ease;

    :global(svg) {
      width: 11px;
      height: 11px;
    }

    &:hover {
      border-color: var(--journal-line-strong);
      background: var(--journal-wash-soft);
    }

    &.primary {
      color: var(--journal-accent);
      border-color: color-mix(in srgb, var(--journal-accent) 40%, var(--journal-line));
      background: var(--journal-wash);

      &:hover {
        background: color-mix(in srgb, var(--journal-accent) 16%, var(--journal-surface));
      }
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }

  @media (max-width: 720px) {
    .card-main {
      grid-template-columns: 42px minmax(0, 1fr);
      gap: 8px 10px;
    }

    .card-index {
      display: none;
    }

    .card-actions {
      grid-column: 1 / -1;
      justify-content: flex-end;
    }

    .variant-row {
      grid-template-columns: minmax(0, 1fr);
      padding-left: 14px;
    }
  }
</style>
