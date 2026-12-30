<script lang="ts">
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import Image from '@/components/base/Image.svelte'
  import type { Position } from '@/components/base/Menu.svelte'
  import { location, push, query, replace } from '@/plugins/routes'
  import { useFetchingListStatus, useListCover } from '@/modules/musicLibrary/reactive.svelte'
  import { buildDownloadCollectionMetaFromMyList } from '@/modules/download/actions'
  import { downloadStore } from '@/modules/download/store.svelte'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
  import { LIST_PIC_ICON } from '@/shared/constants'
  import { t } from '@/plugins/i18n'

  let {
    listInfo,
    active = false,
    onopenmenu,
  }: {
    listInfo: AnyListen.List.MyListInfo
    index: number
    active?: boolean
    onopenmenu?: (position: Position) => void
  } = $props()

  const listId = $derived(listInfo.id)
  const fetching = $derived(useFetchingListStatus(listId))
  const listCover = $derived(useListCover(listInfo))
  const isCurrent = $derived($location === '/library' && $query.id === listInfo.id)
  const isPlaying = $derived($playMusicInfo?.listId === listInfo.id)
  const downloadTarget = $derived(buildDownloadCollectionMetaFromMyList(listInfo))
  const downloadCol = $derived(
    downloadTarget ? downloadStore.getCollectionDownloadState(downloadTarget.collection.collectionId) : null
  )

  const handleSelect = () => {
    const url = `/library?id=${listInfo.id}`
    if ($location == '/library') {
      void replace(url)
    } else {
      void push(url)
    }
  }

  const openMenuAtButton = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    onopenmenu?.({ x: rect.right + 4, y: rect.top })
  }
</script>

<div
  class="row"
  role="group"
  class:active={isCurrent || active}
  class:fetching={fetching.val}
  data-list-id={listInfo.id}
  oncontextmenu={(event) => {
    event.preventDefault()
    event.stopPropagation()
    onopenmenu?.({ x: event.pageX, y: event.pageY })
  }}
>
  <button
    type="button"
    class="row-main"
    aria-label={listInfo.name}
    aria-current={isCurrent ? 'page' : undefined}
    data-ignore-tip
    onclick={handleSelect}
    onkeydown={(event) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault()
        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
        onopenmenu?.({ x: rect.right + 4, y: rect.top + rect.height / 2 })
      }
    }}
  >
    <span class="thumb" aria-hidden="true">
      <Image src={listCover.val} icon={LIST_PIC_ICON[listInfo.id as keyof typeof LIST_PIC_ICON] || 'music'} />
    </span>
    <span class="name">{listInfo.name}</span>
    {#if downloadCol}
      {@const dlLabel = downloadCol.autoSync ? $t('download.badge.auto_sync') : $t('download.badge.offline')}
      <span class="offline-badge" title={dlLabel} aria-label={dlLabel}>
        <SvgIcon name="download" />
      </span>
    {/if}
    {#if isPlaying}
      <span class="playing-dot" aria-hidden="true"></span>
    {/if}
    <span class="count">{listInfo.meta.songCount}</span>
  </button>
  <button
    type="button"
    class="more-btn"
    aria-label={`${listInfo.name} ${$t('extension__actions')}`}
    onclick={openMenuAtButton}
  >
    <SvgIcon name="more" />
  </button>
</div>

<style lang="less">
  .row {
    position: relative;
    display: flex;
    align-items: center;
    border-radius: var(--journal-radius-sm);
    transition:
      background-color 0.16s ease,
      opacity 0.16s ease;

    &:hover {
      background-color: var(--journal-wash-soft);

      .more-btn {
        opacity: 1;
      }
    }

    &:focus-within .more-btn {
      opacity: 1;
    }

    &.active {
      background-color: var(--journal-wash);

      .name {
        font-weight: 650;
        color: var(--journal-accent);
      }

      .count {
        color: var(--journal-accent);
      }
    }

    &.fetching {
      opacity: 0.52;
    }
  }

  .row-main {
    display: flex;
    flex: 1;
    min-width: 0;
    align-items: center;
    gap: 8px;
    min-height: 36px;
    padding: 4px 10px 4px 8px;
    color: var(--journal-ink);
    text-align: left;
    background: transparent;
    border: none;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -2px;
    }
  }

  .thumb {
    flex: none;
    width: 24px;
    height: 24px;
    border-radius: var(--journal-radius-xs);
    overflow: hidden;
  }

  .name {
    flex: 1;
    min-width: 0;
    font-size: 13px;
    line-height: 1.35;
    color: var(--journal-ink);
    .mixin-ellipsis-1();
  }

  .playing-dot {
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
    .row-main {
      padding-right: 32px;
    }
    .more-btn {
      opacity: 0.72;
    }
  }

  @media (forced-colors: active) {
    .row.active {
      background: Highlight;
      .name,
      .count {
        color: HighlightText;
      }
    }
  }
</style>
