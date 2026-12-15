<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { location, query } from '@/plugins/routes'
  import { activeCatalogView } from './catalog'
  import Search from './Search/Search.svelte'
  import Songlist from './Songlist/Songlist.svelte'
  import TopSongs from './TopSongs/TopSongs.svelte'
  import { resourceList } from '@/modules/extension/reactive.svelte'
  import { link } from '@/plugins/routes'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { setLastHistory } from '@/modules/resource/actions'

  const enabled = useSettingValue('onlineResource.enable')
  const activeView = $derived(activeCatalogView($resourceList.resources, $query.t))

  $effect(() => {
    setLastHistory($location, { ...$query })
  })
</script>

<div class="view-container container">
  {#if enabled.val && activeView}
    {#if activeView !== 'search'}
      <header class="catalog-masthead">
        <h1>{$t(`online__type_${activeView}`)}</h1>
        <div id="online-header-right" class="catalog-actions"></div>
      </header>
    {/if}
    {#if activeView == 'search'}
      <Search />
    {:else if activeView == 'songlist' && $resourceList.resources.songlist?.length}
      <Songlist />
    {:else if activeView == 'topSongs' && $resourceList.resources.topSongs?.length}
      <TopSongs />
    {:else}
      <p class="notice" role="status">
        {$t(
          activeView === 'album' && $resourceList.resources.album?.length
            ? 'online.catalog.client_unavailable'
            : 'online.catalog.no_capability'
        )}
      </p>
    {/if}
  {:else}
    <div class="offline-box">
      <small>{$t('journal.title')}</small>
      <h1>{$t('online_resources')}</h1>
      <p>{$t(enabled.val ? 'online.catalog.no_sources' : 'online.catalog.disabled')}</p>
      <a class="cta" href={enabled.val ? '/extenstion' : '/settings?type=app&id=onlineResource'} {@attach link()}>
        {$t(enabled.val ? 'extenstion' : 'setting')} ↗
      </a>
    </div>
  {/if}
</div>

<style lang="less">
  .container {
    background: var(--journal-paper);
    color: var(--journal-ink);
    display: flex;
    flex-flow: column nowrap;

    > :global(div) {
      min-height: 0;
    }
  }

  .catalog-masthead {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px 16px;
    padding: 14px clamp(14px, 2.5vw, 28px) 10px;
    border-bottom: 1px solid var(--journal-line);

    h1 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: clamp(22px, 2.6vw, 30px);
      font-weight: 700;
      line-height: 1.2;
      color: var(--journal-ink);
    }
  }

  .catalog-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }

  .notice {
    padding: 18px clamp(14px, 2.5vw, 28px);
    font-size: 14px;
    color: var(--journal-muted);
  }

  .offline-box {
    flex: none;
    padding: 28px clamp(18px, 3vw, 48px);

    small {
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.06em;
      color: var(--journal-accent);
    }

    h1 {
      margin: 6px 0 10px;
      font-family: var(--journal-serif);
      font-size: clamp(24px, 3vw, 36px);
      font-weight: 700;
      color: var(--journal-ink);
    }

    p {
      margin: 0 0 16px;
      font-size: 14px;
      color: var(--journal-muted);
    }

    .cta {
      display: inline-flex;
      align-items: center;
      min-height: 36px;
      padding: 6px 14px;
      font-size: 13.5px;
      font-weight: 500;
      color: var(--journal-accent-ink);
      background: var(--journal-accent);
      border-radius: var(--journal-radius-sm);
      text-decoration: none;

      &:hover {
        background: var(--journal-accent-hover);
      }
    }
  }
</style>
