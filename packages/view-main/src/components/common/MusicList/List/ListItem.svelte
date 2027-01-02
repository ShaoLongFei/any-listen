<script lang="ts">
  import Badge from '@/components/base/Badge.svelte'
  import Image from '@/components/base/Image.svelte'
  import type { MouseEventHandler } from 'svelte/elements'
  import { fade } from 'svelte/transition'
  import { buildSourceLabel } from '@koda/common/tools'
  import { onMount, tick } from 'svelte'
  import { getMusicPicDelay } from '@/modules/player/store/actions'
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { t } from '@/plugins/i18n'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import MusicHeartBtn from '@/components/common/MusicHeartBtn.svelte'
  import { LIST_IDS } from '@koda/common/constants'
  import { formatDownloadQualityBadge, openSingleDownloadModal } from '@/modules/download/actions'
  import { buildTrackKey, downloadStore } from '@/modules/download/store.svelte'

  let {
    musicinfo,
    listid,
    index,
    source,
    picStyle,
    selected,
    selectedactive,
    playing,
    active,
    oncontextmenu,
    onclick,
    onplay,
  }: {
    musicinfo: Koda.Music.MusicInfo
    listid: string
    source: Koda.Player.SourceType
    index: number
    picStyle: string
    playing?: boolean
    selected?: boolean
    active?: boolean
    selectedactive?: boolean
    oncontextmenu?: MouseEventHandler<HTMLDivElement>
    onclick: (isKey: boolean) => void
    onplay?: () => void
  } = $props()

  let sourceLabel = $derived(buildSourceLabel(musicinfo))
  let trackKey = $derived(buildTrackKey(musicinfo))
  let downloadedQuality = $derived(downloadStore.getTrackDownloadedQuality(trackKey))
  let picUrl = $state<null | string>(null)
  let hovered = $state(false)
  let isShowActionBtn = useSettingValue('list.isShowActionBtn')
  const badgeTypes = ['primary', 'secondary', 'tertiary'] as const

  const handleClick = (event: KeyboardEvent | Event) => {
    if ('key' in event) {
      if (event.repeat) return
      if (event.key === 'Enter') {
        onclick(true)
      }
    } else {
      onclick(false)
    }
  }

  let cancelLoadPic: (() => void) | undefined = undefined
  let retryedLoadPic = false
  let unmounted = false
  let loadSeq = 0
  const cancelCurrentPic = () => {
    cancelLoadPic?.()
    cancelLoadPic = undefined
  }
  const loadPic = () => {
    cancelCurrentPic()
    const seq = ++loadSeq
    let delivered = false
    let cancel: (() => void) | undefined
    cancel = getMusicPicDelay(
      { musicInfo: musicinfo, listId: listid, source, isRefresh: retryedLoadPic },
      (url) => {
        delivered = true
        if (unmounted || seq !== loadSeq) return
        cancel?.()
        if (cancelLoadPic === cancel) {
          cancelLoadPic = undefined
        }
        void tick().then(() => {
          if (unmounted || seq !== loadSeq) return
          picUrl = url
        })
      }
    )
    if (delivered || unmounted || seq !== loadSeq) {
      cancel()
      if (cancelLoadPic === cancel) cancelLoadPic = undefined
    } else {
      cancelLoadPic = cancel
    }
  }

  onMount(() => {
    unmounted = false
    retryedLoadPic = false
    loadPic()
    return () => {
      unmounted = true
      loadSeq += 1
      cancelCurrentPic()
    }
  })
</script>

<div
  class="container"
  class:selected
  class:active
  class:playing
  class:selectedactive
  role="button"
  tabindex="0"
  onkeydown={handleClick}
  onclick={handleClick}
  {oncontextmenu}
  onmouseenter={() => (hovered = true)}
  onmouseleave={() => (hovered = false)}
>
  <div class="pic" style={picStyle}>
    {#if playing}
      <div class="play-icon" transition:fade={{ duration: 150 }}>
        <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
          <use xlink:href="#icon-play" />
        </svg>
      </div>
    {/if}
    <Image
      src={picUrl}
      alt={musicinfo.name}
      onerror={() => {
        picUrl = null
        if (retryedLoadPic) return
        retryedLoadPic = true
        loadPic()
      }}
    />
    {#if hovered}
      <div class="num" transition:fade={{ duration: 140 }}>
        {index + 1}
      </div>
    {/if}
  </div>

  <div class="list-item-cell auto name-cell">
    <div class="name-left">
      <div class="title-line">
        <span class="select name" aria-label={musicinfo.name}>{musicinfo.name}</span>
      </div>
      {#if sourceLabel.length}
        <div class="label">
          {#each sourceLabel as label, idx (idx)}
            <Badge {label} type={badgeTypes[idx % badgeTypes.length]} />
          {/each}
        </div>
      {/if}
    </div>
    {#if isShowActionBtn.val}
      <div class="name-right">
        {#if hovered}
          <div class="auto-hide-btns" transition:fade={{ duration: 140 }}>
            <Btn
              onclick={(evt) => {
                evt.stopPropagation()
                onplay?.()
              }}
              min
              icon
              aria-label={$t('player__play')}
              class={['play-btn']}
            >
              <SvgIcon name="play" />
            </Btn>
            <Btn
              onclick={(evt) => {
                evt.stopPropagation()
                openSingleDownloadModal([musicinfo])
              }}
              min
              icon
              active={Boolean(downloadedQuality)}
              aria-label={downloadedQuality
                ? $t('download.downloaded_badge', { quality: formatDownloadQualityBadge(downloadedQuality) })
                : $t('user_list_music_menu__download')}
              title={downloadedQuality
                ? $t('download.downloaded_badge', { quality: formatDownloadQualityBadge(downloadedQuality) })
                : $t('user_list_music_menu__download')}
              class={['dl-btn']}
            >
              <SvgIcon name="download" />
            </Btn>
          </div>
        {:else if downloadedQuality}
          <span
            class="dl-indicator"
            aria-label={$t('download.downloaded_badge', { quality: formatDownloadQualityBadge(downloadedQuality) })}
            title={$t('download.downloaded_badge', { quality: formatDownloadQualityBadge(downloadedQuality) })}
          >
            <SvgIcon name="download" />
          </span>
        {/if}
        {#if listid !== LIST_IDS.LOVE}
          <MusicHeartBtn {musicinfo} min />
        {/if}
      </div>
    {/if}
  </div>

  <div class="list-item-cell singer-cell">
    <span class="select" aria-label={musicinfo.singer}>{musicinfo.singer}</span>
  </div>

  <div class="list-item-cell album-cell">
    <span class="select" aria-label={musicinfo.meta.albumName}>{musicinfo.meta.albumName}</span>
  </div>

  <div class="list-item-cell time-cell">
    <span class="no-select">{musicinfo.interval || '--:--'}</span>
  </div>
</div>

<style lang="less">
  .container {
    position: relative;
    display: flex;
    flex-flow: row nowrap;
    gap: 10px;
    align-items: center;
    height: 100%;
    padding: 4px 6px;
    font-size: 13px;
    color: var(--journal-ink);
    background-color: transparent;
    border-bottom: 1px solid color-mix(in srgb, var(--journal-line) 65%, transparent);
    outline: none;
    cursor: pointer;
    transition:
      background-color 0.14s ease,
      color 0.14s ease;

    &:not(.active, .selected):hover {
      background-color: var(--journal-wash-soft);
    }

    &.selected {
      background-color: var(--journal-wash);
    }

    &.active {
      background-color: var(--journal-wash-active);
    }

    &.playing {
      .name {
        color: var(--journal-accent);
        font-weight: 700;
      }
    }

    &.selectedactive {
      outline: 1px dashed var(--journal-accent);
      outline-offset: -1px;
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -2px;
    }
  }

  .pic {
    position: relative;
    flex: none;
    overflow: hidden;
    border-radius: var(--journal-radius-sm);

    :global(.pic) {
      transition: opacity 0.16s ease;
    }
  }

  .play-icon {
    position: absolute;
    inset: 0;
    z-index: 1;
    display: grid;
    place-items: center;
    color: var(--journal-accent-ink);
    background: color-mix(in srgb, var(--journal-accent) 78%, transparent);

    svg {
      width: 16px;
      height: 16px;
    }
  }

  .num {
    position: absolute;
    right: 0;
    bottom: 0;
    z-index: 2;
    max-width: 100%;
    padding: 0 4px;
    font-size: 10.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.3;
    color: var(--journal-accent-ink);
    user-select: none;
    background-color: color-mix(in srgb, var(--journal-accent) 84%, transparent);
    border-top-left-radius: var(--journal-radius-xs);
  }

  .list-item-cell {
    position: relative;
    flex: none;
    line-height: 1.35;
    color: var(--journal-muted);
    .mixin-ellipsis-1();

    &.auto {
      flex: auto;
      min-width: 0;
      color: var(--journal-ink);
    }
  }

  .singer-cell {
    flex: 0 0 22%;
  }

  .album-cell {
    flex: 0 0 22%;
  }

  .time-cell {
    flex: 0 0 9%;
    text-align: right;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .name-cell {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .name-left {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    align-items: flex-start;
    justify-content: center;
    gap: 2px;
    min-width: 0;
    overflow: hidden;
  }

  .title-line {
    display: flex;
    align-items: center;
    width: 100%;
    min-width: 0;
  }

  .name {
    font-size: 13.5px;
    font-weight: 550;
    color: var(--journal-ink);
    .mixin-ellipsis-1();
  }

  .label {
    display: flex;
    flex-flow: row nowrap;
    gap: 4px;
    max-width: 100%;
    overflow: hidden;
  }

  .name-right {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 4px;
    align-items: center;
  }

  .auto-hide-btns {
    display: flex;
    flex: none;
    gap: 2px;
    align-items: center;
  }

  .dl-indicator {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    color: var(--journal-accent);

    :global(svg) {
      width: 13px;
      height: 13px;
    }
  }

  @container music-list (max-width: 580px) {
    .container {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      grid-template-rows: 1fr 1fr;
      grid-template-areas:
        'art title time'
        'art artist time';
      gap: 0 10px;
      padding: 4px 6px;
    }

    .pic {
      grid-area: art;
    }

    .name-cell {
      grid-area: title;
      align-self: end;
    }

    .name-left {
      flex-direction: row;
      align-items: center;
      gap: 6px;
    }

    .label {
      flex: none;
    }

    .singer-cell {
      grid-area: artist;
      align-self: start;
      font-size: 12px;
      color: var(--journal-muted);
    }

    .album-cell {
      display: none;
    }

    .time-cell {
      grid-area: time;
      flex: none;
    }
  }

  @media (forced-colors: active) {
    .container.selected,
    .container.active {
      background: Highlight;
      color: HighlightText;
      .name,
      .list-item-cell {
        color: HighlightText;
      }
    }
  }
</style>
