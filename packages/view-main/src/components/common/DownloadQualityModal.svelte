<script lang="ts">
  import { untrack } from 'svelte'
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'
  import { showNotify } from '@/components/apis/notify'
  import { t } from '@/plugins/i18n'
  import { settingState } from '@/modules/setting/store/state'
  import {
    DOWNLOAD_QUALITIES,
    DOWNLOAD_QUALITY_RANK,
    closeDownloadModal,
    enqueueCollection,
    enqueueTracks,
    formatDownloadQualityBadge,
    normalizeDownloadQuality,
    removeCollection,
    upgradeCollectionQuality,
  } from '@/modules/download/actions'
  import { buildTrackKey, downloadStore, type DownloadModalRequest } from '@/modules/download/store.svelte'

  let activeRequest = $state<DownloadModalRequest | null>(null)
  let visible = $state(false)
  let selectedQuality = $state<AnyListen.DownloadV2.DownloadQuality>('320k')
  let submitting = $state(false)
  let disabling = $state(false)

  const qualityOptions = [
    {
      value: '128k' as const,
      labelKey: 'download.quality_128k_label' as const,
      descKey: 'download.quality_128k_desc' as const,
    },
    {
      value: '320k' as const,
      labelKey: 'download.quality_320k_label' as const,
      descKey: 'download.quality_320k_desc' as const,
    },
    {
      value: 'flac' as const,
      labelKey: 'download.quality_flac_label' as const,
      descKey: 'download.quality_flac_desc' as const,
    },
    {
      value: 'flac24bit' as const,
      labelKey: 'download.quality_flac24bit_label' as const,
      descKey: 'download.quality_flac24bit_desc' as const,
    },
  ]

  const dedupeTracks = (tracks: AnyListen.Music.MusicInfo[]) => {
    const seen = new Set<string>()
    const out: Array<{ trackKey: string; track: AnyListen.Music.MusicInfo }> = []
    for (const track of tracks) {
      const trackKey = buildTrackKey(track)
      if (seen.has(trackKey)) continue
      seen.add(trackKey)
      out.push({ trackKey, track })
    }
    return out
  }

  $effect(() => {
    const req = downloadStore.modalRequest
    if (req) {
      untrack(() => {
        const existing =
          req.kind === 'collection' ? downloadStore.getCollectionDownloadState(req.collection.collectionId) : null
        activeRequest = req
        selectedQuality = existing?.preferredQuality
          ? normalizeDownloadQuality(existing.preferredQuality)
          : normalizeDownloadQuality(settingState.setting['player.playQuality'])
        submitting = false
        disabling = false
        visible = true
      })
    } else {
      visible = false
    }
  })

  const existingCollection = $derived(
    activeRequest?.kind === 'collection'
      ? downloadStore.getCollectionDownloadState(activeRequest.collection.collectionId)
      : null
  )

  const isSyncedUserPlaylist = $derived(
    activeRequest?.kind === 'collection' &&
      activeRequest.collection.kind === 'user' &&
      Boolean(existingCollection?.autoSync)
  )

  const uniqueTracks = $derived(activeRequest ? dedupeTracks(activeRequest.tracks) : [])

  const isSingleTrack = $derived(activeRequest?.kind === 'single' && uniqueTracks.length === 1)

  const singleTrack = $derived(isSingleTrack ? uniqueTracks[0] : null)

  const singleTrackQuality = $derived(
    singleTrack ? downloadStore.getTrackDownloadedQuality(singleTrack.trackKey) : null
  )

  const stats = $derived.by(() => {
    const targetRank = DOWNLOAD_QUALITY_RANK[selectedQuality]
    let reusableCount = 0
    let upgradeCount = 0
    let newCount = 0
    for (const item of uniqueTracks) {
      const currentQuality = downloadStore.getTrackDownloadedQuality(item.trackKey)
      if (!currentQuality) {
        newCount++
        continue
      }
      if (DOWNLOAD_QUALITY_RANK[currentQuality] >= targetRank) {
        reusableCount++
      } else {
        upgradeCount++
      }
    }
    return {
      totalCount: uniqueTracks.length,
      reusableCount,
      upgradeCount,
      newCount,
    }
  })

  const modalTitle = $derived.by(() => {
    if (!activeRequest) return ''
    if (activeRequest.kind === 'single') {
      return isSingleTrack
        ? $t('download.modal_title_single')
        : $t('download.modal_title_batch', { count: uniqueTracks.length })
    }
    return isSyncedUserPlaylist ? $t('download.modal_title_manage_sync') : $t('download.modal_title_collection')
  })

  const kindLabel = $derived.by(() => {
    if (!activeRequest || activeRequest.kind !== 'collection') return ''
    switch (activeRequest.collection.kind) {
      case 'user':
        return $t('download.kind_user')
      case 'chart':
        return $t('download.kind_chart')
      case 'online':
        return $t('download.kind_online')
    }
  })

  const confirmLabel = $derived.by(() => {
    if (isSyncedUserPlaylist) return $t('download.btn_update_quality')
    return $t('download.btn_confirm')
  })

  const handleClose = () => {
    if (submitting || disabling) return false
    closeDownloadModal()
    return true
  }

  const handleConfirm = async () => {
    if (!activeRequest || submitting || disabling) return
    submitting = true
    try {
      if (activeRequest.kind === 'single') {
        await enqueueTracks({
          tracks: activeRequest.tracks,
          quality: selectedQuality,
          asSingle: true,
        })
        if (uniqueTracks.length === 1) {
          showNotify($t('download.queued_single', { name: uniqueTracks[0].track.name }))
        } else {
          showNotify($t('download.queued_batch', { count: uniqueTracks.length }))
        }
      } else if (isSyncedUserPlaylist && existingCollection) {
        await upgradeCollectionQuality(existingCollection.collectionId, selectedQuality)
        showNotify($t('download.sync_quality_updated', { name: activeRequest.collection.name }))
      } else {
        await enqueueCollection({
          collection: activeRequest.collection,
          tracks: activeRequest.tracks,
          quality: selectedQuality,
          autoSync: activeRequest.autoSync ?? activeRequest.collection.kind === 'user',
          merge: activeRequest.merge,
        })
        showNotify($t('download.queued_collection', { name: activeRequest.collection.name }))
      }
      closeDownloadModal()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.error_failed', { err: msg }))
    } finally {
      submitting = false
    }
  }

  const handleDisableSync = async () => {
    if (!activeRequest || activeRequest.kind !== 'collection' || !existingCollection || submitting || disabling) return
    const confirmed = await showSimpleConfirmModal(
      $t('download.disable_sync_confirm', { name: activeRequest.collection.name }),
      {
        cancelBtn: $t('btn_cancel'),
        confirmBtn: $t('btn_confirm'),
      }
    )
    if (!confirmed) return
    disabling = true
    try {
      await removeCollection(existingCollection.collectionId)
      showNotify($t('download.disable_sync_done', { name: activeRequest.collection.name }))
      closeDownloadModal()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.error_failed', { err: msg }))
    } finally {
      disabling = false
    }
  }

  const handleQualityKeydown = (event: KeyboardEvent, index: number) => {
    let nextIndex = -1
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % DOWNLOAD_QUALITIES.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + DOWNLOAD_QUALITIES.length) % DOWNLOAD_QUALITIES.length
    }
    if (nextIndex >= 0) {
      event.preventDefault()
      selectedQuality = DOWNLOAD_QUALITIES[nextIndex]
      const container = (event.currentTarget as HTMLElement).closest('[role="radiogroup"]')
      const nextBtn = container?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIndex]
      nextBtn?.focus()
    }
  }
</script>

<Modal
  bind:visible
  teleport="#root"
  width="min(520px, 92vw)"
  maxheight="86vh"
  title={modalTitle}
  onclose={handleClose}
  onafterleave={() => {
    if (!downloadStore.modalRequest) activeRequest = null
  }}
>
  {#if activeRequest}
    <div class="dl-modal">
      <div class="dl-body">
      <div class="target-summary">
        {#if activeRequest.kind === 'single' && singleTrack}
          <div class="target-head">
            <div class="target-title" title={singleTrack.track.name}>{singleTrack.track.name}</div>
            {#if singleTrackQuality}
              <span class="quality-pill">
                <SvgIcon name="download" />
                {$t('download.downloaded_badge', { quality: formatDownloadQualityBadge(singleTrackQuality) })}
              </span>
            {/if}
          </div>
          {#if singleTrack.track.singer}
            <div class="target-sub" title={singleTrack.track.singer}>{singleTrack.track.singer}</div>
          {/if}
          {#if singleTrackQuality && DOWNLOAD_QUALITY_RANK[singleTrackQuality] >= DOWNLOAD_QUALITY_RANK[selectedQuality]}
            <div class="stats-row">
              <span class="stat-chip reuse">{$t('download.stat_already_best')}</span>
            </div>
          {:else if singleTrackQuality}
            <div class="stats-row">
              <span class="stat-chip upgrade">{$t('download.stat_upgrade', { count: 1 })}</span>
            </div>
          {/if}
        {:else if activeRequest.kind === 'single'}
          <div class="target-head">
            <div class="target-title">{$t('download.modal_title_batch', { count: stats.totalCount })}</div>
          </div>
          <div class="stats-row">
            <span class="stat-chip">{$t('download.stat_total', { count: stats.totalCount })}</span>
            {#if stats.reusableCount > 0}
              <span class="stat-chip reuse">{$t('download.stat_reusable', { count: stats.reusableCount })}</span>
            {/if}
            {#if stats.upgradeCount > 0}
              <span class="stat-chip upgrade">{$t('download.stat_upgrade', { count: stats.upgradeCount })}</span>
            {/if}
            {#if stats.newCount > 0}
              <span class="stat-chip">{$t('download.stat_new', { count: stats.newCount })}</span>
            {/if}
          </div>
        {:else}
          <div class="target-head">
            <div class="target-title" title={activeRequest.collection.name}>{activeRequest.collection.name}</div>
            <span class="kind-pill">{kindLabel}</span>
          </div>
          {#if isSyncedUserPlaylist && existingCollection}
            <div class="target-sub">
              {$t('download.sync_status_current', {
                quality: formatDownloadQualityBadge(existingCollection.preferredQuality),
              })}
            </div>
          {/if}
          <div class="stats-row">
            <span class="stat-chip">{$t('download.stat_total', { count: stats.totalCount })}</span>
            {#if stats.reusableCount > 0}
              <span class="stat-chip reuse">{$t('download.stat_reusable', { count: stats.reusableCount })}</span>
            {/if}
            {#if stats.upgradeCount > 0}
              <span class="stat-chip upgrade">{$t('download.stat_upgrade', { count: stats.upgradeCount })}</span>
            {/if}
            {#if stats.newCount > 0}
              <span class="stat-chip">{$t('download.stat_new', { count: stats.newCount })}</span>
            {/if}
          </div>
        {/if}
      </div>

      <section class="quality-section" aria-labelledby="download-quality-heading">
        <h4 id="download-quality-heading" class="section-label">{$t('download.quality_heading')}</h4>
        <div class="quality-grid" role="radiogroup" aria-labelledby="download-quality-heading">
          {#each qualityOptions as opt, idx (opt.value)}
            {@const checked = selectedQuality === opt.value}
            <button
              type="button"
              role="radio"
              aria-checked={checked}
              tabindex={checked ? 0 : -1}
              class="quality-card"
              class:selected={checked}
              onclick={() => {
                selectedQuality = opt.value
              }}
              onkeydown={(e) => handleQualityKeydown(e, idx)}
            >
              <span class="quality-card-top">
                <span class="quality-name">{$t(opt.labelKey)}</span>
                <span class="quality-radio" aria-hidden="true"></span>
              </span>
              <span class="quality-desc">{$t(opt.descKey)}</span>
            </button>
          {/each}
        </div>
        <p class="fallback-note">
          <SvgIcon name="info" />
          <span>{$t('download.fallback_note')}</span>
        </p>
      </section>
      </div>

      <footer class="footer" class:split={isSyncedUserPlaylist}>
        {#if isSyncedUserPlaylist}
          <Btn variant="danger" loading={disabling} disabled={submitting} onclick={handleDisableSync}>
            {$t('download.btn_disable_sync')}
          </Btn>
        {/if}
        <div class="footer-right">
          <Btn variant="secondary" disabled={submitting || disabling} onclick={handleClose}>
            {$t('btn_cancel')}
          </Btn>
          <Btn variant="primary" loading={submitting} disabled={disabling} onclick={handleConfirm}>
            {confirmLabel}
          </Btn>
        </div>
      </footer>
    </div>
  {/if}
</Modal>

<style lang="less">
  .dl-modal {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
    color: var(--journal-ink);
  }

  .dl-body {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    gap: 16px;
    min-height: 0;
    padding: 18px 20px 14px;
    overflow-y: auto;
  }

  .target-summary {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px 14px;
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
  }

  .target-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
  }

  .target-title {
    flex: 1 1 auto;
    min-width: 0;
    font-family: var(--journal-serif);
    font-size: 16px;
    font-weight: 700;
    line-height: 1.3;
    color: var(--journal-ink);
    .mixin-ellipsis-1();
  }

  .target-sub {
    font-size: 12.5px;
    color: var(--journal-muted);
    .mixin-ellipsis-1();
  }

  .quality-pill,
  .kind-pill {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--journal-accent);
    background: var(--journal-wash);
    border: 1px solid color-mix(in srgb, var(--journal-accent) 32%, var(--journal-line));
    border-radius: var(--journal-radius-xs);
    white-space: nowrap;

    :global(svg) {
      width: 12px;
      height: 12px;
    }
  }

  .kind-pill {
    color: var(--journal-muted);
    background: var(--journal-side);
    border-color: var(--journal-line);
  }

  .stats-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding-top: 2px;
  }

  .stat-chip {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
    background: var(--journal-side);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-xs);

    &.reuse {
      color: var(--journal-accent);
      background: var(--journal-wash-soft);
      border-color: color-mix(in srgb, var(--journal-accent) 28%, var(--journal-line));
    }

    &.upgrade {
      font-weight: 600;
      color: var(--journal-ink);
      background: var(--journal-wash);
      border-color: color-mix(in srgb, var(--journal-accent) 45%, var(--journal-line));
    }
  }

  .quality-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .section-label {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: var(--journal-muted);
  }

  .quality-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .quality-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px 12px;
    text-align: left;
    color: var(--journal-ink);
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      background-color 0.16s ease,
      border-color 0.16s ease,
      color 0.16s ease;

    &:hover {
      background: var(--journal-wash-soft);
      border-color: var(--journal-line-strong);
    }

    &.selected {
      background: var(--journal-wash);
      border-color: var(--journal-accent);

      .quality-name {
        color: var(--journal-accent);
      }

      .quality-radio {
        border-color: var(--journal-accent);
        background: var(--journal-accent);
        box-shadow: inset 0 0 0 3px var(--journal-surface);
      }
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .quality-card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .quality-name {
    font-size: 13.5px;
    font-weight: 650;
    color: var(--journal-ink);
  }

  .quality-desc {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
  }

  .quality-radio {
    flex: none;
    width: 14px;
    height: 14px;
    border: 1.5px solid var(--journal-line-strong);
    border-radius: 50%;
    transition:
      border-color 0.16s ease,
      background-color 0.16s ease;
  }

  .fallback-note {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    margin: 0;
    font-size: 12px;
    line-height: 1.45;
    color: var(--journal-muted);

    :global(svg) {
      flex: none;
      width: 14px;
      height: 14px;
      margin-top: 2px;
    }
  }

  .footer {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
    padding: 12px 20px 16px;
    border-top: 1px solid var(--journal-line);

    &.split {
      justify-content: space-between;
    }
  }

  .footer-right {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
  }

  @media (max-width: 520px) {
    .quality-grid {
      grid-template-columns: 1fr;
    }

    .footer.split {
      flex-direction: column;
      align-items: stretch;
    }

    .footer-right {
      justify-content: flex-end;
      margin-left: 0;
    }
  }
</style>
