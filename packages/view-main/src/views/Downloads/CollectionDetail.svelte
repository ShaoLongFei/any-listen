<script lang="ts">
  import { untrack } from 'svelte'
  import { t } from '@/plugins/i18n'
  import { sizeFormate } from '@/shared'
  import Btn from '@/components/base/Btn.svelte'
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'
  import { showNotify } from '@/components/apis/notify'
  import { playQueueWithOrigin } from '@/modules/player/store/actions'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
  import { extensionState } from '@/modules/extension/store/state'
  import { songlistDetailAll } from '@/modules/resource/songlist/detail/actions'
  import { topSongsDetailAll } from '@/modules/resource/topSongs/detail/actions'
  import {
    detachTrackFromCollection,
    formatDownloadQualityBadge,
    getCollectionTracks,
    openCollectionDownloadModal,
    openSingleDownloadModal,
    removeCollection,
    retryCollectionFailed,
  } from '@/modules/download/actions'
  import { buildTrackKey, downloadStore, resolveDownloadCoverUrl } from '@/modules/download/store.svelte'
  import { formatTrackIndex, getCollectionBadgeKey, isTrackPlaying, isValidMusicInfo } from './shared'

  let {
    collection,
    onback,
  }: {
    collection: Koda.DownloadV2.DownloadCollectionRecord
    onback: () => void
  } = $props()

  let rows = $state.raw<Koda.DownloadV2.DownloadCollectionTrackRecord[]>([])
  let loading = $state(true)
  let retrying = $state(false)
  let syncing = $state(false)
  let deleting = $state(false)
  let detachingKey = $state<string | null>(null)
  let fetchSeq = 0
  let syncSeq = 0
  let loadedCollectionId = ''

  const collectionSyncSig = $derived.by(() => {
    const colId = collection.collectionId
    const taskSig = downloadStore.overview.tasks
      .filter((task) => task.targetCollections.includes(colId))
      .map((task) => `${task.trackKey}:${task.status}`)
      .sort()
      .join(',')
    const missingSig = downloadStore.overview.singles
      .filter((track) => track.fileMissing)
      .map((track) => track.trackKey)
      .sort()
      .join(',')
    return [
      colId,
      collection.updatedAt,
      collection.completedCount ?? 0,
      collection.failedCount ?? 0,
      collection.totalCount,
      taskSig,
      missingSig,
    ].join('|')
  })

  const fetchTracks = async (collectionId: string) => {
    const seq = ++fetchSeq
    try {
      const next = await getCollectionTracks(collectionId)
      if (seq !== fetchSeq) return
      rows = next
    } catch (err) {
      if (seq !== fetchSeq) return
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.error_failed', { err: msg }))
    } finally {
      if (seq === fetchSeq) loading = false
    }
  }

  $effect(() => {
    const colId = collection.collectionId
    // Re-fetch only when collection metadata, targeted task statuses, or missing-file flags change.
    void collectionSyncSig
    untrack(() => {
      if (colId !== loadedCollectionId) {
        loadedCollectionId = colId
        rows = []
        loading = true
        syncSeq++
        syncing = false
      }
      void fetchTracks(colId)
    })
  })

  const parsedRows = $derived(
    rows.map((row) => ({
      row,
      parsed: isValidMusicInfo(row.musicInfo) ? row.musicInfo : null,
    }))
  )

  const completedCount = $derived(
    rows.length > 0 ? rows.filter((row) => row.status === 'completed').length : (collection.completedCount ?? 0)
  )
  const failedCount = $derived(
    rows.length > 0 ? rows.filter((row) => row.status === 'failed').length : (collection.failedCount ?? 0)
  )
  const totalCount = $derived(rows.length > 0 ? rows.length : collection.totalCount)

  const playableEntries = $derived.by(() => {
    const out: Array<{ row: Koda.DownloadV2.DownloadCollectionTrackRecord; track: Koda.Music.MusicInfo }> = []
    for (const { row, parsed } of parsedRows) {
      if (row.status !== 'completed' || row.track?.fileMissing || !parsed) continue
      out.push({ row, track: parsed })
    }
    return out
  })

  const collectionTracks = $derived(
    parsedRows.map(({ parsed }) => parsed).filter((track): track is Koda.Music.MusicInfo => track != null)
  )

  const coverSrc = $derived(resolveDownloadCoverUrl(collection.coverFileKey, collection.coverUrl))

  const handlePlayAll = async () => {
    if (!playableEntries.length) {
      showNotify($t('download.collection.no_playable'))
      return
    }
    const skippedCount = rows.length - playableEntries.length
    if (skippedCount > 0) {
      showNotify($t('download.collection.skipped_unplayable', { count: skippedCount }))
    }
    await playQueueWithOrigin(
      { kind: 'download', scope: 'collection', collectionId: collection.collectionId },
      playableEntries.map((entry) => entry.track),
      0,
      true
    )
  }

  const handlePlayRow = async (
    row: Koda.DownloadV2.DownloadCollectionTrackRecord,
    parsed: Koda.Music.MusicInfo | null
  ) => {
    if (!parsed) return
    if (row.track?.fileMissing) {
      openSingleDownloadModal([parsed])
      return
    }
    if (row.status !== 'completed') return
    const idx = playableEntries.findIndex((entry) => entry.row.trackKey === row.trackKey)
    if (idx < 0) return
    await playQueueWithOrigin(
      { kind: 'download', scope: 'collection', collectionId: collection.collectionId },
      playableEntries.map((entry) => entry.track),
      idx,
      true
    )
  }

  const handleSyncUpdates = async () => {
    if (syncing || loading || deleting || (collection.kind !== 'online' && collection.kind !== 'chart')) return
    const platform = collection.sourcePlatform
    const providers =
      collection.kind === 'online'
        ? extensionState.resourceList.resources.songlist
        : extensionState.resourceList.resources.topSongs
    const provider = platform ? providers?.find((item) => item.id === platform) : undefined
    if (!provider) {
      showNotify($t('download.collection.sync_provider_unavailable'))
      return
    }

    const reqSeq = ++syncSeq
    const reqColId = collection.collectionId
    const reqKind = collection.kind
    const reqSourceListId = collection.sourceListId
    const reqMeta: Koda.DownloadV2.EnqueueCollectionMeta = {
      collectionId: collection.collectionId,
      kind: collection.kind,
      sourceListId: collection.sourceListId,
      sourcePlatform: collection.sourcePlatform,
      name: collection.name,
      author: collection.author,
      description: collection.description,
      coverUrl: collection.coverUrl,
    }
    const existingKeys = new Set(rows.map((row) => row.trackKey))
    const currentFailedCount = failedCount

    syncing = true
    try {
      const freshTracks =
        reqKind === 'online'
          ? await songlistDetailAll(provider.extensionId, provider.id, reqSourceListId)
          : await topSongsDetailAll(provider.extensionId, provider.id, reqSourceListId, '')
      if (reqSeq !== syncSeq || collection.collectionId !== reqColId) return
      if (!freshTracks.length) {
        showNotify($t('download.empty_playlist'))
        return
      }
      const newTracks = freshTracks.filter((track) => !existingKeys.has(buildTrackKey(track)))
      if (newTracks.length === 0) {
        if (currentFailedCount > 0) {
          await retryCollectionFailed(reqColId)
          showNotify($t('download.collection.retried_failed', { count: currentFailedCount }))
        } else {
          showNotify($t('download.collection.sync_up_to_date'))
        }
        return
      }
      showNotify($t('download.collection.sync_found_new', { count: newTracks.length }))
      openCollectionDownloadModal(reqMeta, newTracks, false, true)
    } catch (err) {
      if (reqSeq !== syncSeq || collection.collectionId !== reqColId) return
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.collection.sync_failed', { err: msg }))
    } finally {
      if (reqSeq === syncSeq) syncing = false
    }
  }

  const handleRetryFailed = async () => {
    if (retrying || failedCount === 0) return
    retrying = true
    try {
      await retryCollectionFailed(collection.collectionId)
      showNotify($t('download.collection.retried_failed', { count: failedCount }))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.error_failed', { err: msg }))
    } finally {
      retrying = false
    }
  }

  const handleManageQuality = () => {
    openCollectionDownloadModal(
      {
        collectionId: collection.collectionId,
        kind: collection.kind,
        sourceListId: collection.sourceListId,
        sourcePlatform: collection.sourcePlatform,
        name: collection.name,
        author: collection.author,
        description: collection.description,
        coverUrl: collection.coverUrl,
      },
      collectionTracks,
      collection.autoSync
    )
  }

  const handleDeleteCollection = async () => {
    if (deleting) return
    const confirmed = await showSimpleConfirmModal(
      $t('download.actions.remove_collection_confirm', { name: collection.name }),
      { cancelBtn: $t('btn_cancel'), confirmBtn: $t('btn_confirm') }
    )
    if (!confirmed) return
    deleting = true
    try {
      await removeCollection(collection.collectionId)
      showNotify($t('download.collection.removed', { name: collection.name }))
      onback()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.error_failed', { err: msg }))
    } finally {
      deleting = false
    }
  }

  const handleDetachTrack = async (row: Koda.DownloadV2.DownloadCollectionTrackRecord, displayName: string) => {
    if (detachingKey) return
    const confirmed = await showSimpleConfirmModal(
      $t('download.actions.detach_confirm', { name: displayName }),
      { cancelBtn: $t('btn_cancel'), confirmBtn: $t('btn_confirm') }
    )
    if (!confirmed) return
    detachingKey = row.trackKey
    try {
      await detachTrackFromCollection(collection.collectionId, row.trackKey)
      showNotify($t('download.collection.detached', { name: displayName }))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.error_failed', { err: msg }))
    } finally {
      detachingKey = null
    }
  }

  const statusLabelKey = (status: Koda.DownloadV2.DownloadCollectionTrackStatus) => {
    switch (status) {
      case 'completed':
        return 'download.track.status_completed' as const
      case 'downloading':
        return 'download.track.status_downloading' as const
      case 'failed':
        return 'download.track.status_failed' as const
      case 'queued':
        return 'download.track.status_queued' as const
    }
  }
</script>

<div class="detail-view">
  <div class="back-bar">
    <Btn variant="ghost" min icontext onclick={onback}>
      <SvgIcon name="back" />
      {$t('btn_back')}
    </Btn>
  </div>

  <header class="detail-header">
    <div class="cover-box">
      <Image src={coverSrc} icon="music_library" alt={collection.name} />
    </div>
    <div class="detail-meta">
      <div class="badge-row">
        <span class="sync-badge" class:auto={collection.autoSync || collection.kind === 'user'}>
          {$t(getCollectionBadgeKey(collection))}
        </span>
        <span class="quality-badge">{formatDownloadQualityBadge(collection.preferredQuality)}</span>
      </div>
      <h2 title={collection.name}>{collection.name}</h2>
      <div class="stats">
        {#if collection.author}
          <span>{collection.author}</span>
          <span class="sep">·</span>
        {/if}
        <span>{$t('download.collection.progress', { completed: completedCount, total: totalCount })}</span>
        {#if failedCount > 0}
          <span class="failed-text">{$t('download.collection.failed_count', { count: failedCount })}</span>
        {/if}
        <span class="sep">·</span>
        <span>{sizeFormate(collection.totalBytes ?? 0)}</span>
      </div>
      <div class="action-row">
        <Btn variant="primary" middle icontext disabled={!playableEntries.length} onclick={handlePlayAll}>
          <SvgIcon name="play" />
          {$t('play_all')}
        </Btn>
        {#if failedCount > 0}
          <Btn middle icontext loading={retrying} onclick={handleRetryFailed}>
            <SvgIcon name="refresh" />
            {$t('download.actions.retry_failed', { count: failedCount })}
          </Btn>
        {/if}
        {#if collection.kind === 'user'}
          <Btn middle icontext onclick={handleManageQuality}>
            <SvgIcon name="setting-control" />
            {$t('download.collection.manage_quality')}
          </Btn>
        {:else}
          <Btn middle icontext loading={syncing} disabled={loading || deleting} onclick={handleSyncUpdates}>
            <SvgIcon name="synchronize" />
            {$t('download.actions.sync_updates')}
          </Btn>
        {/if}
        <Btn variant="danger" middle icontext loading={deleting} onclick={handleDeleteCollection}>
          <SvgIcon name="erase" />
          {$t('download.actions.remove_collection')}
        </Btn>
      </div>
    </div>
  </header>

  <div class="track-list" role="list">
    {#if loading && rows.length === 0}
      <div class="state-msg">{$t('loading')}</div>
    {:else if rows.length === 0}
      <div class="state-msg">{$t('download.collection.empty_tracks')}</div>
    {:else}
      {#each parsedRows as { row, parsed }, idx (row.trackKey)}
        {@const trackName = row.track?.name || parsed?.name || row.trackKey}
        {@const trackSinger = row.track?.singer || parsed?.singer || ''}
        {@const trackInterval = row.track?.interval || parsed?.interval || '--:--'}
        {@const trackCover = resolveDownloadCoverUrl(
          row.track?.coverFileKey,
          row.track?.coverUrl || parsed?.meta.picUrl
        )}
        {@const playable = row.status === 'completed' && !row.track?.fileMissing && Boolean(parsed)}
        {@const playing = isTrackPlaying($playMusicInfo, row.track?.musicId || parsed?.id || '', row.track?.source || parsed?.meta.source)}
        <div
          class="track-row"
          class:playing
          class:unavailable={row.status !== 'completed' || row.track?.fileMissing}
          role="listitem"
        >
          <button
            type="button"
            class="row-main"
            disabled={!playable && !row.track?.fileMissing}
            onclick={() => void handlePlayRow(row, parsed)}
          >
            <span class="index">{formatTrackIndex(idx)}</span>
            <span class="thumb">
              <Image src={trackCover} icon="music" alt={trackName} />
            </span>
            <span class="info">
              <span class="name" title={trackName}>{trackName}</span>
              {#if trackSinger}
                <span class="singer" title={trackSinger}>{trackSinger}</span>
              {/if}
            </span>
          </button>

          <div class="badges">
            {#if row.status === 'completed' && row.track?.fileMissing}
              <button
                type="button"
                class="missing-badge"
                disabled={!parsed}
                onclick={() => {
                  if (parsed) openSingleDownloadModal([parsed])
                }}
              >
                {$t('download.badge.file_missing')}
              </button>
            {:else if row.status === 'completed' && row.track}
              <span class="quality-badge">{formatDownloadQualityBadge(row.track.actualQuality)}</span>
            {:else}
              <span class={`status-badge status-${row.status}`}>{$t(statusLabelKey(row.status))}</span>
            {/if}
          </div>

          <span class="time-col">{trackInterval}</span>

          {#if !collection.autoSync}
            <Btn
              icon
              min
              variant="ghost"
              disabled={detachingKey === row.trackKey}
              title={$t('download.actions.detach')}
              aria-label={$t('download.actions.detach')}
              onclick={() => void handleDetachTrack(row, trackName)}
            >
              <SvgIcon name="erase" />
            </Btn>
          {/if}
        </div>
      {/each}
    {/if}
  </div>
</div>

<style lang="less">
  .detail-view {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
  }

  .back-bar {
    display: flex;
    flex: none;
    align-items: center;
    padding: 8px clamp(14px, 2.5vw, 28px) 0;
  }

  .detail-header {
    display: flex;
    flex: none;
    align-items: stretch;
    gap: 16px;
    padding: 12px clamp(14px, 2.5vw, 28px) 16px;
    border-bottom: 1px solid var(--journal-line);
    background: var(--journal-paper);
  }

  .cover-box {
    flex: none;
    width: clamp(88px, 12vw, 120px);
    height: clamp(88px, 12vw, 120px);
    border-radius: var(--journal-radius-sm);
    border: 1px solid var(--journal-line);
    overflow: hidden;
    box-shadow: var(--journal-shadow-sm);

    :global(.pic) {
      border: none;
      border-radius: 0;
    }
  }

  .detail-meta {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    flex-direction: column;
    justify-content: space-between;
    gap: 8px;

    h2 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: clamp(18px, 2.1vw, 22px);
      font-weight: 700;
      line-height: 1.25;
      color: var(--journal-ink);
      .mixin-ellipsis-1();
    }
  }

  .badge-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .sync-badge,
  .quality-badge,
  .status-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    font-size: 11px;
    font-weight: 600;
    border-radius: var(--journal-radius-xs);
    white-space: nowrap;
  }

  .sync-badge {
    color: var(--journal-muted);
    background: var(--journal-side);
    border: 1px solid var(--journal-line);

    &.auto {
      color: var(--journal-accent);
      background: var(--journal-wash);
      border-color: color-mix(in srgb, var(--journal-accent) 28%, var(--journal-line));
    }
  }

  .quality-badge {
    color: var(--journal-accent);
    background: var(--journal-wash);
    border: 1px solid color-mix(in srgb, var(--journal-accent) 28%, var(--journal-line));
    font-variant-numeric: tabular-nums;
  }

  .status-badge {
    color: var(--journal-muted);
    background: var(--journal-side);
    border: 1px solid var(--journal-line);

    &.status-downloading {
      color: var(--journal-accent);
      background: var(--journal-wash);
      border-color: color-mix(in srgb, var(--journal-accent) 32%, var(--journal-line));
    }

    &.status-failed {
      color: var(--journal-danger);
      background: color-mix(in srgb, var(--journal-danger) 10%, var(--journal-surface));
      border-color: color-mix(in srgb, var(--journal-danger) 38%, var(--journal-line));
    }
  }

  .missing-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    font-size: 11px;
    font-weight: 600;
    color: var(--journal-danger);
    background: color-mix(in srgb, var(--journal-danger) 10%, var(--journal-surface));
    border: 1px solid color-mix(in srgb, var(--journal-danger) 42%, var(--journal-line));
    border-radius: var(--journal-radius-xs);
    white-space: nowrap;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }

  .stats {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
  }

  .sep {
    opacity: 0.6;
  }

  .failed-text {
    font-weight: 600;
    color: var(--journal-danger);
  }

  .action-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .track-list {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 4px clamp(10px, 2.2vw, 24px) 24px;
  }

  .state-msg {
    padding: 40px 24px;
    text-align: center;
    font-size: 13px;
    color: var(--journal-muted);
  }

  .track-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    border-bottom: 1px solid color-mix(in srgb, var(--journal-line) 65%, transparent);
    border-radius: var(--journal-radius-sm);
    transition: background-color 0.14s ease;

    &:hover {
      background: var(--journal-wash-soft);
    }

    &.playing .name,
    &.playing .index {
      color: var(--journal-accent);
      font-weight: 650;
    }

    &.unavailable .thumb,
    &.unavailable .info {
      opacity: 0.72;
    }
  }

  .row-main {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    align-items: center;
    gap: 10px;
    padding: 2px 0;
    text-align: left;
    color: inherit;
    background: transparent;
    border: none;
    cursor: pointer;

    &:disabled {
      cursor: default;
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
      border-radius: var(--journal-radius-xs);
    }
  }

  .index {
    flex: none;
    width: 26px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
    text-align: center;
  }

  .thumb {
    flex: none;
    width: 36px;
    height: 36px;
    border-radius: var(--journal-radius-xs);
    overflow: hidden;
  }

  .info {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    flex-direction: column;
    gap: 2px;
  }

  .name {
    font-size: 13.5px;
    font-weight: 500;
    color: var(--journal-ink);
    .mixin-ellipsis-1();
  }

  .singer {
    font-size: 12px;
    color: var(--journal-muted);
    .mixin-ellipsis-1();
  }

  .badges {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
  }

  .time-col {
    flex: none;
    width: 48px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
    text-align: right;
  }

  @media (max-width: 650px) {
    .detail-header {
      flex-direction: column;
    }
    .time-col {
      display: none;
    }
  }
</style>
