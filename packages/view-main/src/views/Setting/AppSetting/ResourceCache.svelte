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

  let detail = $state<AnyListen.ResourceCacheDetail>({
    totalSize: 0,
    quotaBytes: 5 * 1024 * 1024 * 1024,
    audioSize: 0,
    audioCount: 0,
    legacySize: 0,
    legacyCount: 0,
    items: [],
  })
  let loading = $state(false)
  let showList = $state(false)
  let filterText = $state('')
  let deletingKey = $state<string | null>(null)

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
    loading = true
    try {
      detail = await getResourceCacheDetail()
    } finally {
      loading = false
    }
  }

  const handleClear = async () => {
    const confirmed = await showSimpleConfirmModal(
      i18n.t('settings.clear_confirm', { name: i18n.t('settings.other.resource_cache') }),
      { cancelBtn: i18n.t('cancel_button_text'), confirmBtn: i18n.t('confirm_button_text') }
    )
    if (!confirmed) return
    await clearCache().catch((err: Error) => {
      console.error('Clear cache error:', err)
      showNotify($t('settings.other.clear_cache_failed', { msg: err.message }))
      throw err
    })
    clearPicCache()
    await refreshDetail()
    showNotify($t('settings.other.clear_cache_success'))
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
    void refreshDetail()
    const onCacheUpdated = (event: Event) => {
      const kind = (event as CustomEvent<string>).detail
      if (!kind || kind === 'resource') void refreshDetail()
    }
    window.addEventListener('anylisten:cache-updated', onCacheUpdated)
    return () => {
      window.removeEventListener('anylisten:cache-updated', onCacheUpdated)
    }
  })
</script>

<TitleContent name={$t('settings.other.resource_cache')}>
  <div class="cache-card">
    <div class="cache-header">
      <div class="metrics">
        <div class="metric">
          <span class="label">{$t('settings.other.resource_cache_label')}</span>
          <strong class="value">{sizeFormate(detail.totalSize)}</strong>
          <span class="quota">/ {sizeFormate(detail.quotaBytes)}</span>
        </div>
        <div class="sub-meta">
          <span>{$t('settings.other.resource_cache_count', { count: detail.audioCount })}</span>
          <span class="dot">·</span>
          <span>{$t('settings.other.resource_cache_global_note')}</span>
        </div>
      </div>
      <div class="actions">
        <Btn min disabled={loading} onclick={() => void refreshDetail()}>
          {$t('settings.other.resource_cache_refresh')}
        </Btn>
        <Btn min onclick={() => { showList = !showList }}>
          {showList ? $t('settings.other.resource_cache_hide_list') : $t('settings.other.resource_cache_show_list')}
        </Btn>
        <Btn min disabled={detail.totalSize === 0} onclick={handleClear}>
          {$t('settings.other.clear_cache')}
        </Btn>
      </div>
    </div>

    {#if showList}
      <div class="cache-detail">
        {#if detail.items.length > 0}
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
                    {#if item.source}
                      <span class="badge">{item.source}</span>
                    {/if}
                    {#if item.quality}
                      <span class="badge">{item.quality}</span>
                    {/if}
                    {#if item.ext}
                      <span class="badge">{item.ext}</span>
                    {/if}
                    <span class="size">{sizeFormate(item.size)}</span>
                    <span class="time">{dateFormat(item.lastAccess, 'Y-M-D h:m')}</span>
                    {#if !item.name}
                      <span class="key-hint">{item.key.slice(0, 12)}…</span>
                    {/if}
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
    max-width: 680px;
    padding: 12px 14px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .cache-header {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .metrics {
    display: flex;
    flex-flow: column nowrap;
    gap: 4px;
  }

  .metric {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 13px;
  }

  .label,
  .quota,
  .sub-meta {
    color: var(--journal-muted);
  }

  .sub-meta {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    gap: 6px;
    font-size: 12px;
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
    max-height: 280px;
    overflow-y: auto;
    padding-right: 4px;
  }

  .cache-row {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 7px 10px;
    background-color: var(--journal-paper);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
  }

  .row-info {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-flow: column nowrap;
    gap: 3px;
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
    gap: 6px;
    font-size: 11.5px;
    color: var(--journal-muted);
    font-variant-numeric: tabular-nums;
  }

  .badge {
    padding: 0 5px;
    font-size: 11px;
    text-transform: uppercase;
    border: 1px solid var(--journal-line);
    border-radius: 3px;
    background-color: var(--journal-surface);
  }

  .key-hint {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    opacity: 0.75;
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
