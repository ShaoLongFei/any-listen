<script lang="ts">
  import { extT } from '@/modules/extension/i18n'
  import ResultNotice from './ResultNotice.svelte'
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
      resources[action] = list.map(s => ({ ...s, sId: getSourceId(s) }))
    }
    return searchCatalog(resources)
  })
  const active = $derived(providers.find(p => p.source.sId === $query.s) ?? providers[0])
  const type = $derived(active?.types.find(type => type === $query.qt) ?? active?.types[0])
  const keyword = $derived(($query.q || '').trim())
  const tabs = $derived(active?.types.map(id => ({ id, label: $t(`online__search_type_${id}`) })) ?? [])
  function select(s: string, qt?: SearchType) {
    replaceRoute('/online', { t: 'search', s, qt, q: $query.q })
  }
  $effect(() => {
    if (active && ($query.s !== active.source.sId || $query.qt !== type)) select(active.source.sId, type)
  })
</script>

<section class="results" aria-label={$t('online.search.results')}>
  <div class="masthead">
    <h1 title={keyword}>{keyword || $t('online.search.results')}</h1>
    {#if tabs.length}
      <div class="types" role="group" aria-label={$t('online.search.type')}>
        {#each tabs as tab (tab.id)}
          <button type="button" aria-pressed={type === tab.id} onclick={() => active && type !== tab.id && select(active.source.sId, tab.id)}>{tab.label}</button>
        {/each}
      </div>
    {/if}
  </div>
  <label class="source">
    {$t('online.search.source')}
    <select value={active?.source.sId} onchange={(evt) => {
      const provider = providers.find(p => p.source.sId === evt.currentTarget.value)
      if (provider) select(provider.source.sId, type && provider.types.includes(type) ? type : provider.types[0])
    }}>
      {#each providers as provider (provider.source.sId)}
        <option value={provider.source.sId}>{$extT(provider.source.extensionId, provider.source.name)}</option>
      {/each}
    </select>
  </label>
  {#if !active || !type || type === 'album'}
    <p class="capability" role="status">{$t(type === 'album' ? 'online.catalog.client_unavailable' : 'online.catalog.no_capability')}</p>
  {:else if !keyword}
    <ResultNotice state="idle" />
  {:else}
    {#key active.source.sId}
      {#if type === 'music'}<Music source={active.source} />{:else}<Songlist source={active.source} />{/if}
    {/key}
  {/if}
</section>

<style lang="less">
  .results { display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 0; padding: 12px clamp(12px, 2.5vw, 32px) 0; color: var(--journal-ink); background: var(--journal-paper); }
  .masthead { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 16px; padding-bottom: 8px; border-bottom: 2px solid var(--journal-ink); }
  h1 { min-width: 0; max-width: 100%; overflow: hidden; font: bold clamp(24px, 3.4vw, 44px)/1.16 var(--journal-serif); text-overflow: ellipsis; white-space: nowrap; }
  .types { display: flex; flex-wrap: wrap; gap: 4px; }
  button, select { color: inherit; font: inherit; cursor: pointer; }
  .types button { min-height: 32px; padding: 3px 10px; font-size: 13px; background: transparent; border: 1px solid transparent; border-radius: 3px; }
  .types button[aria-pressed='true'] { color: var(--journal-paper); background: var(--journal-ink); }
  .types button:hover { border-color: var(--journal-muted); }
  .source { display: flex; gap: 10px; align-items: center; padding: 8px 0; color: var(--journal-muted); font-size: 13px; border-bottom: 1px solid var(--journal-line); }
  select { min-width: 0; max-width: 80%; min-height: 32px; padding: 3px 6px; color: var(--journal-ink); background: var(--journal-paper); border: 1px solid var(--journal-line); border-radius: 3px; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--journal-accent); outline-offset: 2px; }
  /* A search returns an index of playlists; the browse page keeps its cover grid. */
  .results :global(.songlist-list .list-container ul) { display: flex; flex-direction: column; align-items: stretch; gap: 0; padding: 0; }
  .results :global(.songlist-list .list-item) { grid-template-columns: 48px minmax(0, 1fr); align-items: center; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--journal-line); }
  .results :global(.songlist-list .list-item .image) { border-radius: 3px; }
  .results :global(.songlist-list .desc > div) { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 12px; }
  .results :global(.songlist-list .desc h4) { color: var(--journal-ink); }
  .results :global(.songlist-list .desc p), .results :global(.songlist-info) { color: var(--journal-muted); }
  .capability { padding: 20px 0; color: var(--journal-muted); }
</style>
