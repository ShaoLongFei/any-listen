<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { sizeFormate } from '@/shared'
  import Btn from '@/components/base/Btn.svelte'
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import MusicHeartBtn from '@/components/common/MusicHeartBtn.svelte'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'
  import { showNotify } from '@/components/apis/notify'
  import { playQueueWithOrigin } from '@/modules/player/store/actions'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
  import {
    formatDownloadQualityBadge,
    openSingleDownloadModal,
    removeSingleTracks,
  } from '@/modules/download/actions'
  import { downloadStore, resolveDownloadCoverUrl } from '@/modules/download/store.svelte'
  import { formatTrackIndex, isTrackPlaying, isValidMusicInfo } from './shared'

  let searchQuery = $state('')
  let batchMode = $state(false)
  let selectedKeys = $state.raw<string[]>([])
  let removing = $state(false)

  const singles = $derived(downloadStore.overview.singles.filter((item) => item.isSingle))

  const filteredSingles = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return singles
    return singles.filter((item) => {
      const badge = formatDownloadQualityBadge(item.actualQuality).toLowerCase()
      return (
        item.name.toLowerCase().includes(q) ||
        item.singer.toLowerCase().includes(q) ||
        (item.albumName?.toLowerCase().includes(q) ?? false) ||
        item.actualQuality.toLowerCase().includes(q) ||
        badge.includes(q)
      )
    })
  })

  const selectedKeySet = $derived(new Set(selectedKeys))

  $effect(() => {
    const validKeys = new Set(singles.map((item) => item.trackKey))
    if (selectedKeys.some((k) => !validKeys.has(k))) {
      selectedKeys = selectedKeys.filter((k) => validKeys.has(k))
    }
  })

  const allFilteredSelected = $derived(
    filteredSingles.length > 0 && filteredSingles.every((item) => selectedKeySet.has(item.trackKey))
  )

  const playableEntries = $derived.by(() => {
    const entries: Array<{ record: Koda.DownloadV2.DownloadedTrackRecord; track: Koda.Music.MusicInfo }> = []
    for (const record of filteredSingles) {
      if (record.fileMissing) continue
      if (!isValidMusicInfo(record.track)) continue
      entries.push({ record, track: record.track })
    }
    return entries
  })

  const handlePlayAll = async () => {
    if (!playableEntries.length) return
    await playQueueWithOrigin(
      { kind: 'download', scope: 'singles', collectionId: null },
      playableEntries.map((e) => e.track),
      0,
      true
    )
  }

  const handlePlayTrack = async (record: Koda.DownloadV2.DownloadedTrackRecord) => {
    if (!isValidMusicInfo(record.track)) return
    const parsed = record.track
    if (record.fileMissing) {
      openSingleDownloadModal([parsed])
      return
    }
    const idx = playableEntries.findIndex((e) => e.record.trackKey === record.trackKey)
    if (idx >= 0) {
      await playQueueWithOrigin(
        { kind: 'download', scope: 'singles', collectionId: null },
        playableEntries.map((e) => e.track),
        idx,
        true
      )
    } else {
      await playQueueWithOrigin({ kind: 'download', scope: 'singles', collectionId: null }, [parsed], 0, true)
    }
  }

  const handleRedownload = (record: Koda.DownloadV2.DownloadedTrackRecord) => {
    if (!isValidMusicInfo(record.track)) return
    openSingleDownloadModal([record.track])
  }

  const toggleSelect = (trackKey: string) => {
    if (selectedKeySet.has(trackKey)) {
      selectedKeys = selectedKeys.filter((k) => k !== trackKey)
    } else {
      selectedKeys = [...selectedKeys, trackKey]
    }
  }

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      const visible = new Set(filteredSingles.map((item) => item.trackKey))
      selectedKeys = selectedKeys.filter((k) => !visible.has(k))
    } else {
      const next = new Set(selectedKeys)
      for (const item of filteredSingles) next.add(item.trackKey)
      selectedKeys = [...next]
    }
  }

  const handleRemoveSingle = async (record: Koda.DownloadV2.DownloadedTrackRecord) => {
    if (removing) return
    const confirmed = await showSimpleConfirmModal(
      $t('download.actions.remove_single_confirm', { name: record.name }),
      { cancelBtn: $t('btn_cancel'), confirmBtn: $t('btn_confirm') }
    )
    if (!confirmed) return
    removing = true
    try {
      await removeSingleTracks([record.trackKey])
      showNotify($t('download.singles.removed', { count: 1 }))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.error_failed', { err: msg }))
    } finally {
      removing = false
    }
  }

  const handleRemoveSelected = async () => {
    if (!selectedKeys.length || removing) return
    const count = selectedKeys.length
    const confirmed = await showSimpleConfirmModal(
      $t('download.actions.remove_singles_confirm', { count }),
      { cancelBtn: $t('btn_cancel'), confirmBtn: $t('btn_confirm') }
    )
    if (!confirmed) return
    removing = true
    try {
      await removeSingleTracks(selectedKeys)
      selectedKeys = []
      batchMode = false
      showNotify($t('download.singles.removed', { count }))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.error_failed', { err: msg }))
    } finally {
      removing = false
    }
  }
</script>

<div class="singles-tab">
  {#if singles.length > 0}
    <div class="toolbar">
      <div class="toolbar-left">
        <Btn variant="primary" middle icontext disabled={!playableEntries.length} onclick={handlePlayAll}>
          <SvgIcon name="play" />
          {$t('play_all')}
        </Btn>
        <div class="search-wrap">
          <SvgIcon name="search" />
          <input
            type="search"
            class="search-input"
            bind:value={searchQuery}
            placeholder={$t('download.singles.search_placeholder')}
            aria-label={$t('download.singles.search_placeholder')}
          />
        </div>
      </div>

      <div class="toolbar-right">
        {#if batchMode}
          <Btn middle onclick={toggleSelectAll} disabled={!filteredSingles.length}>
            {allFilteredSelected ? $t('btn_unselect_all') : $t('btn_select_all')}
          </Btn>
          <Btn
            variant="danger"
            middle
            icontext
            disabled={!selectedKeys.length || removing}
            onclick={handleRemoveSelected}
          >
            <SvgIcon name="erase" />
            {$t('download.actions.remove_selected', { count: selectedKeys.length })}
          </Btn>
        {/if}
        <Btn
          middle
          active={batchMode}
          aria-pressed={batchMode}
          icontext
          onclick={() => {
            batchMode = !batchMode
            if (!batchMode) selectedKeys = []
          }}
        >
          <SvgIcon name="multiple" />
          {batchMode ? $t('batch_select_exit') : $t('batch_select')}
        </Btn>
      </div>
    </div>

    {#if filteredSingles.length === 0}
      <div class="empty-state">
        <SvgIcon name="search" />
        <p>{$t('download.empty.search_no_match')}</p>
      </div>
    {:else}
      <div class="track-list" role="list">
        {#each filteredSingles as item, idx (item.trackKey)}
          {@const parsed = isValidMusicInfo(item.track) ? item.track : null}
          {@const playing = isTrackPlaying($playMusicInfo, item.musicId, item.source)}
          {@const checked = selectedKeySet.has(item.trackKey)}
          {@const coverSrc = resolveDownloadCoverUrl(item.coverFileKey, item.coverUrl || parsed?.meta.picUrl)}
          <div class="track-row" class:playing class:selected={checked} class:missing={item.fileMissing} role="listitem">
            {#if batchMode}
              <label class="checkbox-wrap">
                <input
                  type="checkbox"
                  checked={checked}
                  aria-label={item.name}
                  onchange={() => toggleSelect(item.trackKey)}
                />
              </label>
            {/if}

            <button
              type="button"
              class="row-main"
              onclick={() => {
                if (batchMode) {
                  toggleSelect(item.trackKey)
                } else {
                  void handlePlayTrack(item)
                }
              }}
            >
              <span class="index">{formatTrackIndex(idx)}</span>
              <span class="cover">
                <Image src={coverSrc} icon="music" alt={item.name} />
              </span>
              <span class="info">
                <span class="title" title={item.name}>{item.name}</span>
                <span class="meta">
                  <span class="singer">{item.singer}</span>
                  {#if item.albumName}
                    <span class="sep">·</span>
                    <span class="album">{item.albumName}</span>
                  {/if}
                </span>
              </span>
            </button>

            <div class="badges">
              {#if item.fileMissing}
                <button
                  type="button"
                  class="missing-badge"
                  disabled={!parsed}
                  onclick={() => handleRedownload(item)}
                >
                  {$t('download.badge.file_missing')}
                </button>
              {/if}
              <span class="quality-badge">{formatDownloadQualityBadge(item.actualQuality)}</span>
            </div>

            <span class="size-col">{sizeFormate(item.audioSizeBytes)}</span>
            <span class="time-col">{item.interval || '--:--'}</span>

            <div class="row-actions">
              {#if parsed}
                <MusicHeartBtn musicinfo={parsed} min />
              {/if}
              <Btn
                icon
                min
                variant="ghost"
                disabled={!parsed}
                title={$t('download.actions.redownload')}
                aria-label={$t('download.actions.redownload')}
                onclick={() => handleRedownload(item)}
              >
                <SvgIcon name="refresh" />
              </Btn>
              <Btn
                icon
                min
                variant="ghost"
                disabled={removing}
                title={$t('btn_remove')}
                aria-label={$t('btn_remove')}
                onclick={() => void handleRemoveSingle(item)}
              >
                <SvgIcon name="erase" />
              </Btn>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  {:else}
    <div class="empty-state">
      <div class="empty-icon" aria-hidden="true">
        <SvgIcon name="download" />
      </div>
      <h2>{$t('download.empty.singles_title')}</h2>
      <p>{$t('download.empty.singles_desc')}</p>
    </div>
  {/if}
</div>

<style lang="less">
  .singles-tab {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
  }

  .toolbar {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 14px;
    padding: 12px clamp(14px, 2.5vw, 28px);
    border-bottom: 1px solid var(--journal-line);
    background: var(--journal-paper);
  }

  .toolbar-left,
  .toolbar-right {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .toolbar-left {
    flex: 1 1 320px;
    min-width: 0;
  }

  .search-wrap {
    position: relative;
    display: flex;
    flex: 1 1 200px;
    max-width: 340px;
    min-width: 160px;
    align-items: center;

    :global(svg) {
      position: absolute;
      left: 10px;
      width: 14px;
      height: 14px;
      color: var(--journal-muted);
      pointer-events: none;
    }
  }

  .search-input {
    width: 100%;
    min-height: 32px;
    padding: 5px 10px 5px 30px;
    font-size: 13px;
    color: var(--journal-ink);
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    outline: none;
    transition: border-color 0.16s ease;

    &::placeholder {
      color: var(--journal-muted);
    }

    &:focus {
      border-color: var(--journal-accent);
    }
  }

  .track-list {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 4px clamp(10px, 2.2vw, 24px) 24px;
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

    &.selected {
      background: var(--journal-wash);
    }

    &.playing .title,
    &.playing .index {
      color: var(--journal-accent);
      font-weight: 650;
    }

    &.missing .cover {
      opacity: 0.6;
    }
  }

  .checkbox-wrap {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 24px;
    cursor: pointer;

    input {
      width: 15px;
      height: 15px;
      accent-color: var(--journal-accent);
      cursor: pointer;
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

  .cover {
    flex: none;
    width: 38px;
    height: 38px;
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

  .title {
    font-size: 13.5px;
    font-weight: 500;
    color: var(--journal-ink);
    .mixin-ellipsis-1();
  }

  .meta {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--journal-muted);
    .mixin-ellipsis-1();
  }

  .sep {
    opacity: 0.65;
  }

  .badges {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
  }

  .quality-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--journal-accent);
    background: var(--journal-wash);
    border: 1px solid color-mix(in srgb, var(--journal-accent) 30%, var(--journal-line));
    border-radius: var(--journal-radius-xs);
    white-space: nowrap;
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

    &:disabled {
      cursor: not-allowed;
      opacity: 0.5;
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }

  .size-col,
  .time-col {
    flex: none;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
    text-align: right;
  }

  .size-col {
    width: 66px;
  }

  .time-col {
    width: 48px;
  }

  .row-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
  }

  .empty-state {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 48px 24px;
    text-align: center;
    color: var(--journal-muted);

    h2 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: 17px;
      font-weight: 650;
      color: var(--journal-ink);
    }

    p {
      margin: 0;
      max-width: 380px;
      font-size: 13px;
      line-height: 1.5;
    }

    :global(svg) {
      width: 28px;
      height: 28px;
      opacity: 0.55;
    }
  }

  .empty-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    background: var(--journal-wash-soft);
    border: 1px solid var(--journal-line);
    color: var(--journal-accent);
  }

  @media (max-width: 720px) {
    .size-col,
    .album,
    .sep {
      display: none;
    }
  }

  @media (max-width: 520px) {
    .time-col {
      display: none;
    }
  }
</style>
