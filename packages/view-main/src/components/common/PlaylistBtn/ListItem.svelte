<script lang="ts">
  import Badge from '@/components/base/Badge.svelte'
  import Image from '@/components/base/Image.svelte'
  import { fade } from 'svelte/transition'
  import { buildSourceLabel } from '@koda/common/tools'
  import type { MouseEventHandler } from 'svelte/elements'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { t } from '@/plugins/i18n'
  import Btn from '@/components/base/Btn.svelte'
  import { scrollListTo } from '@/modules/app/store/action'
  import { onMount, tick } from 'svelte'
  import { getMusicPicDelay, playIndex } from '@/modules/player/store/actions'
  import { removeMusic } from './shared'

  let {
    info,
    picstyle,
    index,
    playing,
    upnext = false,
    onlocate,
    oncontextmenu,
    onclick,
  }: {
    info: Koda.Player.PlayMusicInfo
    index: number
    picstyle: string
    playing: boolean
    upnext?: boolean
    onlocate?: () => void
    oncontextmenu?: MouseEventHandler<HTMLDivElement>
    onclick: (isKey: boolean) => void
  } = $props()

  let sourceLabel = $derived(buildSourceLabel(info.musicInfo))
  let picUrl = $state<null | string>(null)
  const badgeTypes = ['primary', 'secondary', 'tertiary'] as const

  const handleClick = (event: KeyboardEvent | Event) => {
    if ('key' in event) {
      if (event.repeat || event.key != 'Enter') return
      onclick(true)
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
      { musicInfo: info.musicInfo, listId: info.listId, source: info.source, isRefresh: retryedLoadPic },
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
  class="queue-item"
  class:playing
  class:played={info.played && !playing}
  role="button"
  tabindex="0"
  onkeydown={handleClick}
  onclick={handleClick}
  {oncontextmenu}
>
  <div class="pic" style={picstyle}>
    {#if playing}
      <div class="play-icon" transition:fade={{ duration: 150 }}>
        <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
          <use xlink:href="#icon-play" />
        </svg>
      </div>
    {/if}
    <Image
      src={picUrl}
      onerror={() => {
        picUrl = null
        if (retryedLoadPic) return
        retryedLoadPic = true
        loadPic()
      }}
    />
  </div>
  <div class="name-info">
    <div class="name" title={info.musicInfo.name}>
      <h4>{info.musicInfo.name}</h4>
      {#if upnext}
        <span class="up-next-pill">{$t('playlist__up_next')}</span>
      {/if}
      {#if sourceLabel.length}
        {#each sourceLabel as label, idx (idx)}
          <Badge {label} opacity={0.85} type={badgeTypes[idx % badgeTypes.length]} />
        {/each}
      {/if}
    </div>
    <div class="singer">
      {#if info.musicInfo.singer}
        <span title={info.musicInfo.singer}>{info.musicInfo.singer}</span>
      {/if}
      {#if info.musicInfo.meta.albumName}
        <span title={info.musicInfo.meta.albumName}>{info.musicInfo.meta.albumName}</span>
      {/if}
    </div>
  </div>
  {#if info.playLater}
    <div class="play-later" title={$t('user_list_music_menu__play_later')}>
      <SvgIcon name="step-into" />
    </div>
  {/if}
  <div class="btns">
    <Btn
      variant="ghost"
      icon
      aria-label={$t('player__play')}
      onclick={(evt) => {
        evt.stopPropagation()
        playIndex(index)
      }}
    >
      <SvgIcon name="play" />
    </Btn>
    <Btn
      variant="ghost"
      icon
      aria-label={$t('playlist__locate')}
      onclick={(evt) => {
        evt.stopPropagation()
        scrollListTo(info.listId, info.source, info.musicInfo)
        onlocate?.()
      }}
    >
      <SvgIcon name="visit" />
    </Btn>
    <Btn
      variant="ghost"
      icon
      aria-label={$t('playlist__remove')}
      onclick={async (evt) => {
        evt.stopPropagation()
        await removeMusic(info.itemId)
      }}
    >
      <SvgIcon name="multiply" />
    </Btn>
  </div>
  <div class="time">
    <span class="no-select">{info.musicInfo.interval || '--:--'}</span>
  </div>
</div>

<style lang="less">
  .queue-item {
    position: relative;
    display: flex;
    flex-flow: row nowrap;
    gap: 10px;
    align-items: center;
    height: 100%;
    padding: 0 14px;
    font-size: 13px;
    color: var(--journal-ink);
    cursor: pointer;
    background-color: transparent;
    border-bottom: 1px solid var(--journal-line);
    transition: background-color 0.14s ease, opacity 0.14s ease;

    &.played {
      opacity: 0.56;
    }

    &:hover {
      background-color: var(--journal-wash-soft);

      .btns {
        opacity: 1;
      }
    }

    &:focus-within {
      .btns {
        opacity: 1;
      }
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -2px;
    }

    &.playing {
      background-color: var(--journal-accent-soft);

      h4 {
        color: var(--journal-accent);
        font-weight: 600;
      }
    }
  }

  .pic {
    position: relative;
    flex: none;
    overflow: hidden;
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
  }

  .play-icon {
    position: absolute;
    inset: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 7px;
    color: var(--journal-accent-ink);
    background-color: color-mix(in srgb, var(--journal-accent) 82%, transparent);
  }

  .name-info {
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    gap: 2px;
    min-width: 0;

    .name {
      display: flex;
      flex-flow: row nowrap;
      gap: 5px;
      align-items: center;
      min-width: 0;
    }

    h4 {
      margin: 0;
      font-size: 13.5px;
      font-weight: 500;
      color: var(--journal-ink);
      .mixin-ellipsis-1();
    }

    .singer {
      display: flex;
      flex-flow: row nowrap;
      font-size: 12px;
      color: var(--journal-muted);

      span {
        .mixin-ellipsis-1();
        + span::before {
          display: inline-block;
          padding: 0 4px;
          color: var(--journal-subtle);
          content: '·';
        }
      }
    }
  }

  .up-next-pill {
    flex: none;
    padding: 1px 6px;
    font-size: 10.5px;
    font-weight: 600;
    color: var(--journal-accent);
    background-color: var(--journal-accent-soft);
    border-radius: 999px;
  }

  .play-later {
    flex: none;
    color: var(--journal-accent);
    :global(svg) {
      width: 15px;
      height: 15px;
    }
  }

  .btns {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 2px;
    opacity: 0;
    transition: opacity 0.14s ease;
  }

  @media (pointer: coarse), (max-width: 650px) {
    .btns {
      opacity: 1;
    }
  }

  .time {
    flex: none;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
  }
</style>
