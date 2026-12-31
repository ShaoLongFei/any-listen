<script lang="ts">
  import { onMount } from 'svelte'
  import { t } from '@/plugins/i18n'
  import { query } from '@/plugins/routes'
  import { setLastHistory } from '@/modules/resource/actions'
  import { sizeFormate } from '@/shared'
  import { downloadStore, refreshDownloadOverview } from '@/modules/download/store.svelte'
  import SinglesTab from './SinglesTab.svelte'
  import CollectionsTab from './CollectionsTab.svelte'
  import CollectionDetail from './CollectionDetail.svelte'
  import QueueTab from './QueueTab.svelte'

  type DownloadTab = 'singles' | 'collections' | 'queue'
  const TABS: readonly DownloadTab[] = ['singles', 'collections', 'queue']

  let activeTab = $state<DownloadTab>('singles')
  let selectedCollectionId = $state<string | null>(null)

  const singlesCount = $derived(downloadStore.overview.singles.filter((item) => item.isSingle).length)
  const collectionsCount = $derived(downloadStore.overview.collections.length)
  const queueCount = $derived(downloadStore.overview.tasks.length)
  const hasActiveTasks = $derived(downloadStore.activeTaskCount > 0)

  const selectedCollection = $derived(
    selectedCollectionId
      ? downloadStore.overview.collections.find((col) => col.collectionId === selectedCollectionId) ?? null
      : null
  )

  $effect(() => {
    setLastHistory('/download', {})
  })

  $effect(() => {
    const requestedTab = $query.tab
    if (requestedTab === 'singles' || requestedTab === 'collections' || requestedTab === 'queue') {
      activeTab = requestedTab
      selectedCollectionId = null
    }
  })

  $effect(() => {
    if (selectedCollectionId && !selectedCollection) {
      selectedCollectionId = null
    }
  })

  onMount(() => {
    void refreshDownloadOverview()
  })

  const selectTab = (tab: DownloadTab) => {
    activeTab = tab
    selectedCollectionId = null
  }

  const handleTabKeydown = (event: KeyboardEvent, index: number) => {
    let nextIndex = -1
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = TABS.length - 1
    if (nextIndex < 0) return
    event.preventDefault()
    selectTab(TABS[nextIndex])
    const tablist = (event.currentTarget as HTMLElement).closest('[role="tablist"]')
    tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus()
  }
</script>

<div class="view-container downloads-page">
  <header class="page-header">
    <div class="heading">
      <div class="title-row">
        <h1>{$t('download.page.title')}</h1>
        <span class="storage-badge">
          {$t('download.page.storage_used', { size: sizeFormate(downloadStore.overview.totalBytes) })}
        </span>
      </div>
      <p class="subtitle">{$t('download.page.subtitle')}</p>
    </div>

    <div class="tabs" role="tablist" aria-label={$t('download.page.title')}>
      <button
        type="button"
        role="tab"
        id="downloads-tab-singles"
        aria-selected={activeTab === 'singles'}
        aria-controls="downloads-panel-singles"
        tabindex={activeTab === 'singles' ? 0 : -1}
        class="tab-btn"
        class:active={activeTab === 'singles'}
        onclick={() => selectTab('singles')}
        onkeydown={(e) => handleTabKeydown(e, 0)}
      >
        <span>{$t('download.tab.singles')}</span>
        <span class="tab-count">{singlesCount}</span>
      </button>

      <button
        type="button"
        role="tab"
        id="downloads-tab-collections"
        aria-selected={activeTab === 'collections'}
        aria-controls="downloads-panel-collections"
        tabindex={activeTab === 'collections' ? 0 : -1}
        class="tab-btn"
        class:active={activeTab === 'collections'}
        onclick={() => selectTab('collections')}
        onkeydown={(e) => handleTabKeydown(e, 1)}
      >
        <span>{$t('download.tab.collections')}</span>
        <span class="tab-count">{collectionsCount}</span>
      </button>

      <button
        type="button"
        role="tab"
        id="downloads-tab-queue"
        aria-selected={activeTab === 'queue'}
        aria-controls="downloads-panel-queue"
        tabindex={activeTab === 'queue' ? 0 : -1}
        class="tab-btn"
        class:active={activeTab === 'queue'}
        onclick={() => selectTab('queue')}
        onkeydown={(e) => handleTabKeydown(e, 2)}
      >
        <span>{$t('download.tab.queue')}</span>
        <span class="tab-count">{queueCount}</span>
        {#if hasActiveTasks}
          <span class="active-dot" aria-hidden="true"></span>
        {/if}
      </button>
    </div>
  </header>

  <main class="page-body">
    {#if activeTab === 'singles'}
      <div role="tabpanel" id="downloads-panel-singles" aria-labelledby="downloads-tab-singles" class="panel">
        <SinglesTab />
      </div>
    {:else if activeTab === 'collections'}
      <div role="tabpanel" id="downloads-panel-collections" aria-labelledby="downloads-tab-collections" class="panel">
        {#if selectedCollection}
          <CollectionDetail
            collection={selectedCollection}
            onback={() => {
              selectedCollectionId = null
            }}
          />
        {:else}
          <CollectionsTab
            onopen={(collectionId) => {
              selectedCollectionId = collectionId
            }}
          />
        {/if}
      </div>
    {:else}
      <div role="tabpanel" id="downloads-panel-queue" aria-labelledby="downloads-tab-queue" class="panel">
        <QueueTab />
      </div>
    {/if}
  </main>
</div>

<style lang="less">
  .downloads-page {
    display: flex;
    flex: auto;
    flex-direction: column;
    min-height: 0;
    background: transparent;
    color: var(--journal-ink);
  }

  .page-header {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 14px;
    padding: 18px clamp(14px, 2.5vw, 28px) 0;
    border-bottom: 1px solid var(--journal-line);
    background: var(--journal-toolbar-glass);
    backdrop-filter: blur(var(--journal-glass-blur));
  }

  .heading {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px 14px;

    h1 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: clamp(20px, 2.4vw, 26px);
      font-weight: 700;
      line-height: 1.2;
      color: var(--journal-ink);
    }
  }

  .storage-badge {
    display: inline-flex;
    align-items: center;
    padding: 3px 10px;
    font-size: 12px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--journal-accent);
    background: var(--journal-wash);
    border: 1px solid color-mix(in srgb, var(--journal-accent) 28%, var(--journal-line));
    border-radius: 999px;
  }

  .subtitle {
    margin: 0;
    font-size: 12.5px;
    color: var(--journal-muted);
  }

  .tabs {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 4px;
    overflow-x: auto;
  }

  .tab-btn {
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 6px;
    padding: 9px 14px 10px;
    font-size: 13.5px;
    font-weight: 500;
    color: var(--journal-muted);
    background: transparent;
    border: none;
    border-bottom: 2px solid transparent;
    cursor: pointer;
    transition:
      color 0.16s ease,
      border-color 0.16s ease,
      background-color 0.16s ease;

    &:hover {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
    }

    &.active {
      font-weight: 650;
      color: var(--journal-accent);
      border-bottom-color: var(--journal-accent);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -2px;
      border-radius: var(--journal-radius-xs);
    }
  }

  .tab-count {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: inherit;
    opacity: 0.82;
  }

  .active-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--journal-accent);
  }

  .page-body {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }

  .panel {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    overflow: hidden;
  }

  @media (max-width: 768px) {
    .page-header {
      gap: 10px;
      padding: 12px 12px 0;
    }

    .tabs {
      scrollbar-width: none;
      &::-webkit-scrollbar {
        display: none;
      }
    }

    .tab-btn {
      padding: 9px 11px 10px;
      min-height: 40px;
    }
  }
</style>
