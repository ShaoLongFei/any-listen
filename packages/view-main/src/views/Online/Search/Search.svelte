<script lang="ts">
  import ResultNotice from './ResultNotice.svelte'
  import Source from '../Source.svelte'
  import { resourceList } from '@/modules/extension/reactive.svelte'
  import { replaceRoute } from '@/modules/resource/actions'
  import { t } from '@/plugins/i18n'
  import { query } from '@/plugins/routes'
  import { getSourceId, type SourceType } from '../shared.svelte'
  import { searchCatalog, type SearchType } from '../catalog'
  import Music from './Music/List.svelte'
  import Songlist from './Songlist/List.svelte'

  const providers = $derived.by(() => {
    const resources: Record<string, SourceType[]> = {}
    for (const [action, list] of Object.entries($resourceList.resources)) {
      resources[action] = list.map((s) => ({ ...s, sId: getSourceId(s) }))
    }
    return searchCatalog(resources)
  })
  const sourceList = $derived(providers.map((p) => p.source))
  const active = $derived(providers.find((p) => p.source.sId === $query.s) ?? providers[0])
  const type = $derived(active?.types.find((type) => type === $query.qt) ?? active?.types[0])
  const keyword = $derived(($query.q || '').trim())
  const tabs = $derived(active?.types.map((id) => ({ id, label: $t(`online__search_type_${id}`) })) ?? [])

  function select(s: string, qt?: SearchType) {
    replaceRoute('/online', { t: 'search', s, qt, q: $query.q })
  }

  $effect(() => {
    if (active && ($query.s !== active.source.sId || $query.qt !== type)) select(active.source.sId, type)
  })
</script>

<section class="results" aria-label={$t('online.search.results')}>
  <header class="masthead">
    <h1 title={keyword}>{keyword || $t('online.search.results')}</h1>
    {#if tabs.length}
      <div class="types" role="group" aria-label={$t('online.search.type')}>
        {#each tabs as tab (tab.id)}
          <button
            type="button"
            class="type-btn"
            class:active={type === tab.id}
            aria-pressed={type === tab.id}
            onclick={() => active && type !== tab.id && select(active.source.sId, tab.id)}
          >
            {tab.label}
          </button>
        {/each}
      </div>
    {/if}
  </header>

  {#if sourceList.length}
    <Source
      list={sourceList}
      active={active?.source.sId}
      ariaLabel={$t('online.search.source')}
      onchange={(source) => {
        const provider = providers.find((p) => p.source.sId === source.sId)
        if (provider) select(provider.source.sId, type && provider.types.includes(type) ? type : provider.types[0])
      }}
    />
  {/if}

  <div class="result-body">
    {#if !active || !type || type === 'album'}
      <p class="capability" role="status">
        {$t(type === 'album' ? 'online.catalog.client_unavailable' : 'online.catalog.no_capability')}
      </p>
    {:else if !keyword}
      <ResultNotice state="idle" />
    {:else}
      {#key active.source.sId}
        {#if type === 'music'}
          <Music source={active.source} />
        {:else}
          <Songlist source={active.source} />
        {/if}
      {/key}
    {/if}
  </div>
</section>

<style lang="less">
  .results {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    color: var(--journal-ink);
    background: var(--journal-paper);
  }

  .masthead {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    padding: 14px clamp(14px, 2.5vw, 28px) 10px;
    border-bottom: 1px solid var(--journal-line);
  }

  h1 {
    margin: 0;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    font-family: var(--journal-serif);
    font-size: clamp(22px, 2.6vw, 30px);
    font-weight: 700;
    line-height: 1.2;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .types {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 3px;
    background: var(--journal-side);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .type-btn {
    min-height: 28px;
    padding: 3px 12px;
    font-size: 13px;
    font-weight: 500;
    color: var(--journal-muted);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      background-color 0.16s ease,
      color 0.16s ease,
      border-color 0.16s ease;

    &:hover:not(.active) {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
    }

    &.active {
      color: var(--journal-accent);
      font-weight: 600;
      background: var(--journal-surface);
      border-color: var(--journal-line);
      box-shadow: var(--journal-shadow-sm);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }

  .result-body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  /* Search songlist results render as a clean editorial index */
  .result-body :global(.songlist-list .list-container ul) {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0;
    padding: 4px clamp(14px, 2.5vw, 28px) 20px;
  }

  .result-body :global(.songlist-list .list-item) {
    grid-template-columns: 48px minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    padding: 10px 4px;
    border-bottom: 1px solid var(--journal-line);
    border-radius: 0;
  }

  .result-body :global(.songlist-list .desc > .meta-row) {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 12px;
  }

  .capability {
    padding: 20px clamp(14px, 2.5vw, 28px);
    font-size: 14px;
    color: var(--journal-muted);
  }

  @media (forced-colors: active) {
    .type-btn.active {
      background: Highlight;
      color: HighlightText;
    }
  }
</style>
