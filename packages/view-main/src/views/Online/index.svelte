<script lang="ts">
  import { t } from '@/plugins/i18n'
  import Header from './Header.svelte'
  import { location, query } from '@/plugins/routes'
  import { activeCatalogView } from './catalog'
  import Search from './Search/Search.svelte'
  import Songlist from './Songlist/Songlist.svelte'
  import TopSongs from './TopSongs/TopSongs.svelte'
  import { resourceList } from '@/modules/extension/reactive.svelte'
  import { link } from '@/plugins/routes'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  const enabled = useSettingValue('onlineResource.enable')
  import { setLastHistory } from '@/modules/resource/actions'

  const activeView = $derived(activeCatalogView($resourceList.resources, $query.t))

  $effect(() => {
    setLastHistory($location, { ...$query })
  })
</script>

<div class="view-container container">
  {#if enabled.val && activeView}
    {#if activeView !== 'search'}<div class="intro"><h1>{$t(`online__type_${activeView}`)}</h1></div>{/if}
    <Header activeview={activeView} />
    {#if activeView == 'search'}
      <Search />
    {:else if activeView == 'songlist' && $resourceList.resources.songlist?.length}
      <Songlist />
    {:else if activeView == 'topSongs' && $resourceList.resources.topSongs?.length}
      <TopSongs />
    {:else}
      <p class="notice" role="status">{$t(activeView === 'album' && $resourceList.resources.album?.length ? 'online.catalog.client_unavailable' : 'online.catalog.no_capability')}</p>
    {/if}
  {:else}
    <div class="intro"><small>ANY LISTEN &nbsp; / &nbsp; CATALOG</small><h1>{$t('online_resources')}</h1><p>{$t(enabled.val ? 'online.catalog.no_sources' : 'online.catalog.disabled')}</p><a href={enabled.val ? '/extenstion' : '/settings?type=app&id=onlineResource'} {@attach link()}>{$t(enabled.val ? 'extenstion' : 'setting')} ↗</a></div>
  {/if}
</div>

<style lang="less">
  .container {
    background: var(--journal-paper);
    color: var(--journal-ink);
    --color-primary: var(--journal-accent);
    --color-button-font: var(--journal-ink);
    --color-button-background: transparent;
    --color-button-background-selected: var(--journal-line);
    --color-button-background-hover: var(--journal-side);
    --color-button-background-active: var(--journal-line);
    display: flex;
    flex-flow: column nowrap;
    > :global(div) {
      min-height: 0;
    }
  }
  .notice { padding: 12px 16px; }
  .intro {flex:none;padding:14px 18px 10px;}.intro small {font-size:10px;letter-spacing:.16em;}.intro h1 {font-size:clamp(26px,3vw,40px);font-weight:800;letter-spacing:-.05em;}.intro p {margin:14px 0;}.intro a {color:inherit;}
</style>
