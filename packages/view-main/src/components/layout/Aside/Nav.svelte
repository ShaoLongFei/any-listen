<script lang="ts">
  import { link, location, query } from '@/plugins/routes'
  import { t } from '@/plugins/i18n'
  import { LIST_IDS } from '@koda/common/constants'
  import { defaultLists } from '@/modules/musicLibrary/reactive.svelte'
  import { downloadStore } from '@/modules/download/store.svelte'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
  import type { Position } from '@/components/base/Menu.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { getSkinNavIconUrl, type SkinNavIconKey } from '@/modules/theme/skinAssets'
  import { skinState } from '@/modules/theme/skinController.svelte'

  let {
    activeMenuListId = null,
    onopenmenu,
  }: {
    activeMenuListId?: string | null
    onopenmenu?: (item: Koda.List.MyListInfo, position: Position) => void
  } = $props()

  const discoverItems = $derived<Array<{ url: string; name: string; icon: string; navIconKey: SkinNavIconKey }>>([
    { url: '/', name: $t('journal.discover'), icon: 'home', navIconKey: 'discover' },
    { url: '/online?t=topSongs', name: $t('online__type_topSongs'), icon: 'increase', navIconKey: 'charts' },
    { url: '/online?t=songlist', name: $t('online__type_songlist'), icon: 'music_library', navIconKey: 'songlists' },
  ])

  const loveInfo = $derived($defaultLists.find((l) => l.id === LIST_IDS.LOVE))
  const loveOfflineSynced = $derived(
    Boolean(downloadStore.getCollectionDownloadState(`user:${LIST_IDS.LOVE}`)?.autoSync)
  )
  const downloadedTotalCount = $derived(
    downloadStore.overview.singles.filter((item) => item.isSingle).length +
      downloadStore.overview.collections.length
  )
  const hasActiveDownloads = $derived(downloadStore.activeTaskCount > 0)

  const myMusicItems = $derived([
    {
      id: LIST_IDS.LOVE,
      url: `/library?id=${LIST_IDS.LOVE}`,
      name: loveInfo?.name || $t('list_name__love'),
      icon: 'love',
      navIconKey: 'favorites' as SkinNavIconKey | undefined,
      count: loveInfo?.meta.songCount,
      listInfo: loveInfo,
      offlineSynced: loveOfflineSynced,
      activeDot: false,
    },
    {
      id: LIST_IDS.LAST_PLAYED,
      url: `/library?id=${LIST_IDS.LAST_PLAYED}`,
      name: $t('list_name__last_play'),
      icon: 'memories',
      navIconKey: 'history' as SkinNavIconKey | undefined,
      count: undefined as number | undefined,
      listInfo: undefined as Koda.List.MyListInfo | undefined,
      offlineSynced: false,
      activeDot: false,
    },
    {
      id: 'downloads',
      url: '/download',
      name: $t('download.nav_title'),
      icon: 'download',
      navIconKey: 'downloads' as SkinNavIconKey | undefined,
      count: downloadedTotalCount > 0 ? downloadedTotalCount : undefined,
      listInfo: undefined as Koda.List.MyListInfo | undefined,
      offlineSynced: false,
      activeDot: hasActiveDownloads,
    },
  ])

  const selected = $derived.by(() => {
    if ($location === '/online') return '/online?t=' + $query.t
    if ($location.startsWith('/online/')) return '/online?t=' + $location.split('/')[2]
    if ($location === '/library' && $query.id) return `/library?id=${$query.id}`
    return $location
  })

  const openListMenuAtButton = (event: MouseEvent, listInfo: Koda.List.MyListInfo) => {
    event.preventDefault()
    event.stopPropagation()
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    onopenmenu?.(listInfo, { x: rect.right + 4, y: rect.top })
  }
</script>

<nav class="aside-nav" aria-label={$t('journal.nav.discover')}>
  <section class="nav-group">
    <h2>{$t('journal.nav.discover')}</h2>
    {#each discoverItems as item (item.url)}
      {@const skinNavIcon = getSkinNavIconUrl(skinState.id, item.navIconKey)}
      <a
        href={item.url}
        {@attach link()}
        class="nav-row"
        class:active={selected === item.url}
        aria-current={selected === item.url ? 'page' : undefined}
      >
        {#if skinNavIcon}
          <img class="nav-ip-icon" src={skinNavIcon} alt="" aria-hidden="true" draggable="false" />
        {:else}
          <SvgIcon name={item.icon} />
        {/if}
        <span class="label">{item.name}</span>
      </a>
    {/each}
  </section>

  <section class="nav-group my-music-group">
    <h2>{$t('journal.nav.my_music')}</h2>
    {#each myMusicItems as item (item.id)}
      {@const isCurrent = selected === item.url}
      {@const isPlaying = $playMusicInfo?.listId === item.id}
      {@const skinNavIcon = item.navIconKey ? getSkinNavIconUrl(skinState.id, item.navIconKey) : null}
      <div
        class="nav-row-wrap"
        role="group"
        class:active={isCurrent || activeMenuListId === item.id}
        data-list-id={item.id}
        oncontextmenu={(event) => {
          if (!item.listInfo) return
          event.preventDefault()
          event.stopPropagation()
          onopenmenu?.(item.listInfo, { x: event.pageX, y: event.pageY })
        }}
      >
        <a
          href={item.url}
          {@attach link()}
          class="nav-row"
          class:active={isCurrent || activeMenuListId === item.id}
          aria-current={isCurrent ? 'page' : undefined}
        >
          {#if skinNavIcon}
            <img class="nav-ip-icon" src={skinNavIcon} alt="" aria-hidden="true" draggable="false" />
          {:else}
            <SvgIcon name={item.icon} />
          {/if}
          <span class="label">{item.name}</span>
          {#if item.offlineSynced}
            <span class="offline-badge" title={$t('download.badge.auto_sync')} aria-label={$t('download.badge.auto_sync')}>
              <SvgIcon name="download" />
            </span>
          {/if}
          {#if item.activeDot}
            <span class="active-dl-dot" aria-hidden="true"></span>
          {/if}
          {#if isPlaying}
            <span class="playing-dot" aria-hidden="true"></span>
          {/if}
          {#if item.count != null}
            <span class="count">{item.count}</span>
          {/if}
        </a>
        {#if item.listInfo}
          <button
            type="button"
            class="more-btn"
            aria-label={`${item.name} ${$t('extension__actions')}`}
            onclick={(event) => openListMenuAtButton(event, item.listInfo!)}
          >
            <SvgIcon name="more" />
          </button>
        {/if}
      </div>
    {/each}
  </section>
</nav>

<style lang="less">
  .aside-nav {
    padding: 4px 12px 2px;
    flex: none;
  }

  .nav-group {
    margin-bottom: 12px;

    &:last-child {
      margin-bottom: 6px;
    }
  }

  h2 {
    padding: 0 10px;
    margin-bottom: 4px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.08em;
    color: var(--journal-muted);
  }

  .nav-row-wrap {
    position: relative;
    display: flex;
    align-items: center;
    border-radius: var(--journal-radius-sm);

    &:hover .more-btn,
    &:focus-within .more-btn {
      opacity: 1;
    }
  }

  .nav-row {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 10px;
    min-height: 34px;
    padding: 4px 10px;
    color: var(--journal-ink);
    text-decoration: none;
    border-radius: var(--journal-radius-sm);
    font-size: 13.5px;
    transition:
      background-color 0.16s ease,
      color 0.16s ease;

    &:hover {
      background: var(--journal-wash-soft);
      color: var(--journal-ink);
    }

    &.active {
      font-weight: 650;
      color: var(--journal-accent);
      background: var(--journal-wash);
      box-shadow: var(--journal-surface-highlight), inset 0 0 0 1px color-mix(in srgb, var(--journal-accent) 24%, transparent);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -2px;
    }

    :global(svg) {
      flex: none;
      width: 17px;
      height: 17px;
      color: inherit;
    }

    .nav-ip-icon {
      flex: none;
      width: 22px;
      height: 22px;
      object-fit: contain;
      opacity: 0.88;
      transform: scale(0.96);
      transition:
        transform 0.16s ease,
        opacity 0.16s ease;
    }

    &:hover .nav-ip-icon,
    &.active .nav-ip-icon {
      opacity: 1;
      transform: scale(1.1);
    }
  }

  .label {
    flex: 1;
    min-width: 0;
    .mixin-ellipsis-1();
  }

  .playing-dot,
  .active-dl-dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--journal-accent);
  }

  .offline-badge {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    color: var(--journal-accent);
    opacity: 0.85;

    :global(svg) {
      width: 12px;
      height: 12px;
    }
  }

  .count {
    flex: none;
    font-size: 12px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
  }

  .nav-row.active .count {
    color: var(--journal-accent);
  }

  .more-btn {
    position: absolute;
    right: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    color: var(--journal-muted);
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-xs);
    cursor: pointer;
    opacity: 0;
    transition:
      opacity 0.14s ease,
      color 0.14s ease,
      background-color 0.14s ease;

    :global(svg) {
      width: 13px;
      height: 13px;
    }

    &:hover {
      color: var(--journal-accent);
      background: var(--journal-wash-soft);
    }

    &:focus-visible {
      opacity: 1;
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }

  @media (pointer: coarse) {
    .nav-row {
      padding-right: 32px;
    }
    .more-btn {
      opacity: 0.72;
    }
  }

  @media (forced-colors: active) {
    .nav-row.active {
      background: Highlight;
      color: HighlightText;
      .count {
        color: HighlightText;
      }
    }
  }
</style>
