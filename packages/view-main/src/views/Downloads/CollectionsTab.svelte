<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { sizeFormate } from '@/shared'
  import Btn from '@/components/base/Btn.svelte'
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'
  import { showNotify } from '@/components/apis/notify'
  import { formatDownloadQualityBadge, removeCollection } from '@/modules/download/actions'
  import { downloadStore, resolveDownloadCoverUrl } from '@/modules/download/store.svelte'
  import { getCollectionBadgeKey } from './shared'

  let {
    onopen,
  }: {
    onopen: (collectionId: string) => void
  } = $props()

  let removingId = $state<string | null>(null)
  const collections = $derived(downloadStore.overview.collections)

  const handleRemove = async (col: AnyListen.DownloadV2.DownloadCollectionRecord) => {
    if (removingId) return
    const confirmed = await showSimpleConfirmModal(
      $t('download.actions.remove_collection_confirm', { name: col.name }),
      { cancelBtn: $t('btn_cancel'), confirmBtn: $t('btn_confirm') }
    )
    if (!confirmed) return
    removingId = col.collectionId
    try {
      await removeCollection(col.collectionId)
      showNotify($t('download.collection.removed', { name: col.name }))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.error_failed', { err: msg }))
    } finally {
      removingId = null
    }
  }
</script>

<div class="collections-tab">
  {#if collections.length > 0}
    <div class="grid">
      {#each collections as col (col.collectionId)}
        {@const completed = col.completedCount ?? 0}
        {@const failed = col.failedCount ?? 0}
        {@const total = col.totalCount}
        {@const progressPct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0}
        {@const coverSrc = resolveDownloadCoverUrl(col.coverFileKey, col.coverUrl)}
        <article class="card">
          <button type="button" class="card-main" onclick={() => onopen(col.collectionId)}>
            <span class="cover">
              <Image src={coverSrc} icon="music_library" alt={col.name} />
            </span>
            <span class="body">
              <span class="badge-row">
                <span class="sync-badge" class:auto={col.autoSync || col.kind === 'user'}>
                  {$t(getCollectionBadgeKey(col))}
                </span>
                <span class="quality-badge">{formatDownloadQualityBadge(col.preferredQuality)}</span>
              </span>
              <span class="title" title={col.name}>{col.name}</span>
              <span class="progress-text">
                <span>{$t('download.collection.progress', { completed, total })}</span>
                {#if failed > 0}
                  <span class="failed-pill">{$t('download.collection.failed_count', { count: failed })}</span>
                {/if}
              </span>
              <span class="progress-track" aria-hidden="true">
                <span class="progress-fill" style:width={`${progressPct}%`}></span>
              </span>
              <span class="size-text">{sizeFormate(col.totalBytes ?? 0)}</span>
            </span>
          </button>

          <div class="card-delete">
            <Btn
              icon
              min
              variant="ghost"
              disabled={removingId === col.collectionId}
              title={$t('download.actions.remove_collection')}
              aria-label={$t('download.actions.remove_collection')}
              onclick={() => void handleRemove(col)}
            >
              <SvgIcon name="erase" />
            </Btn>
          </div>
        </article>
      {/each}
    </div>
  {:else}
    <div class="empty-state">
      <div class="empty-icon" aria-hidden="true">
        <SvgIcon name="music_library" />
      </div>
      <h2>{$t('download.empty.collections_title')}</h2>
      <p>{$t('download.empty.collections_desc')}</p>
    </div>
  {/if}
</div>

<style lang="less">
  .collections-tab {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    overflow-y: auto;
    padding: 16px clamp(14px, 2.5vw, 28px) 28px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
    gap: 12px;
    align-content: start;
  }

  .card {
    position: relative;
    display: flex;
    align-items: stretch;
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    overflow: hidden;
    transition:
      border-color 0.16s ease,
      background-color 0.16s ease,
      box-shadow 0.16s ease;

    &:hover {
      border-color: var(--journal-line-strong);
      background: var(--journal-wash-soft);
      box-shadow: var(--journal-shadow-sm);
    }
  }

  .card-main {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    align-items: center;
    gap: 12px;
    padding: 12px 42px 12px 12px;
    text-align: left;
    color: inherit;
    background: transparent;
    border: none;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -2px;
      border-radius: var(--journal-radius-md);
    }
  }

  .cover {
    flex: none;
    width: 72px;
    height: 72px;
    border-radius: var(--journal-radius-sm);
    overflow: hidden;
    border: 1px solid var(--journal-line);

    :global(.pic) {
      border: none;
      border-radius: 0;
    }
  }

  .body {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    flex-direction: column;
    gap: 5px;
  }

  .badge-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
  }

  .sync-badge,
  .quality-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    font-size: 10.5px;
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
    color: var(--journal-ink);
    background: var(--journal-paper);
    border: 1px solid var(--journal-line);
    font-variant-numeric: tabular-nums;
  }

  .title {
    font-family: var(--journal-serif);
    font-size: 15px;
    font-weight: 650;
    line-height: 1.25;
    color: var(--journal-ink);
    .mixin-ellipsis-1();
  }

  .progress-text {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
  }

  .failed-pill {
    padding: 0 5px;
    font-size: 11px;
    font-weight: 600;
    color: var(--journal-danger);
    background: color-mix(in srgb, var(--journal-danger) 10%, var(--journal-surface));
    border: 1px solid color-mix(in srgb, var(--journal-danger) 35%, var(--journal-line));
    border-radius: var(--journal-radius-xs);
  }

  .progress-track {
    width: 100%;
    height: 4px;
    border-radius: 999px;
    background: var(--journal-wash);
    overflow: hidden;
  }

  .progress-fill {
    display: block;
    height: 100%;
    border-radius: 999px;
    background: var(--journal-accent);
    transition: width 0.2s ease;
  }

  .size-text {
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
  }

  .card-delete {
    position: absolute;
    top: 8px;
    right: 8px;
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
      max-width: 400px;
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
</style>
