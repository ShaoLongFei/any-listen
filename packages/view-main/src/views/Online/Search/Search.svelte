<script lang="ts">
  import Portal from '@/components/base/Portal.svelte'
  import Tab from '@/components/base/Tab.svelte'
  import { resourceList } from '@/modules/extension/reactive.svelte'
  import { replaceRoute } from '@/modules/resource/actions'
  import { t } from '@/plugins/i18n'
  import { query } from '@/plugins/routes'
  import { getSourceId, type SourceType } from '../shared.svelte'
  import { searchCatalog, type SearchType } from '../catalog'
  import Source from '../Source.svelte'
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
  const tabs = $derived(active?.types.map(id => ({ id, label: $t(`online__search_type_${id}`) })) ?? [])
  function select(s: string, qt?: SearchType) {
    replaceRoute('/online', { t: 'search', s, qt, q: $query.q })
  }
  $effect(() => {
    if (active && ($query.s !== active.source.sId || $query.qt !== type)) select(active.source.sId, type)
  })
</script>

<Portal to="#online-header-right">
  {#if tabs.length}<Tab list={tabs} itemkey="id" itemlabel="label" min value={type} onchange={(item) => active && select(active.source.sId, item.id)} />{/if}
</Portal>
<div class="results">
  <Source list={providers.map(p => p.source)} active={active?.source.sId} onchange={source => {
    const types = providers.find(p => p.source.sId === source.sId)?.types ?? []
    select(source.sId, type && types.includes(type) ? type : types[0])
  }} />
  {#key active?.source.sId}
    {#if active && type === 'music'}<Music source={active.source} />
    {:else if active && type === 'songlist'}<Songlist source={active.source} />
    {:else}<p role="status">{$t(type === 'album' ? 'online.catalog.client_unavailable' : 'online.catalog.no_capability')}</p>{/if}
  {/key}
</div>

<style lang="less">
  .results { display: flex; flex: 1; flex-direction: column; min-height: 0; padding-top: 10px; }
  p { padding: 12px 16px; color: var(--color-font-label); }
</style>
