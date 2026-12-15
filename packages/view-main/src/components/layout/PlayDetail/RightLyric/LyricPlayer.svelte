<script lang="ts">
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { lyricLines } from '@/modules/lyric/reactive.svelte'
  import { musicInfo, statusText } from '@/modules/player/reactive.svelte'
  import { t } from '@/plugins/i18n'
  import { useLyric } from './useLyric.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { fade } from 'svelte/transition'
  import { onMount, type ComponentExports } from 'svelte'
  import { onDomSizeChanged } from '@any-listen/web'
  import LyricMenu from './LyricMenu.svelte'

  let domLyric = $state<HTMLElement>()
  let domLyricText = $state<HTMLElement>()
  let domSkipLine = $state<HTMLElement>()
  let isMsDown = $state(false)
  let isStopScroll = $state(false)
  let timeStr = $state('--:--')
  let winRadio = $state(Math.max(0.82, Math.min(1.25, document.getElementById('root')!.clientWidth / 1020)))
  const textAlign = useSettingValue('playDetail.style.align')
  const isZoomActiveLrc = useSettingValue('playDetail.isZoomActiveLrc')
  const fontSize = useSettingValue('playDetail.style.fontSize')
  const fontWeight = useSettingValue('playDetail.style.fontWeight')
  const styles = $derived(
    `--play-detail-lrc-font-size:${(fontSize.val / 100 + 0.8) * winRadio}rem; text-align:${textAlign.val};`
  )
  let lyricMenu = $state<ComponentExports<typeof LyricMenu>>()

  const emptyMessage = $derived.by(() => {
    if (!$musicInfo.name) return $t('journal.start')
    if ($statusText) return $statusText
    return $t('play_detail.no_lyric')
  })

  const {
    handleLyricMouseDown,
    handleLyricTouchStart,
    handleWheel,
    handleSkipPlay,
    handleSkipMouseEnter,
    handleSkipMouseLeave,
  } = useLyric({
    get domLyric() {
      return domLyric
    },
    get domLyricText() {
      return domLyricText
    },
    get domSkipLine() {
      return domSkipLine
    },
    onSetMsDown(_isMsDown) {
      isMsDown = _isMsDown
    },
    onSetStopScroll(_isStop) {
      isStopScroll = _isStop
    },
    onSetTimeStr(_timeStr) {
      timeStr = _timeStr
    },
  })

  onMount(() => {
    const unsub = onDomSizeChanged(document.getElementById('root')!, (width) => {
      winRadio = Math.max(0.82, Math.min(1.25, width / 1020))
    })
    return () => {
      unsub()
    }
  })
</script>

<div class="lyric-wrap">
  <button
    type="button"
    class="lyric-options-btn"
    aria-label={$t('play_detail.lyric_options')}
    title={$t('play_detail.lyric_options')}
    onclick={(event) => {
      event.stopPropagation()
      const rect = event.currentTarget.getBoundingClientRect()
      lyricMenu?.show(rect.left, rect.bottom + 6)
    }}
  >
    Aa
  </button>

  <div
    bind:this={domLyric}
    class:draging={isMsDown}
    class:lrc-active-zoom={isZoomActiveLrc.val}
    class:font-weight={fontWeight.val}
    class:text-left={textAlign.val === 'left'}
    class:text-center={textAlign.val === 'center'}
    class:text-right={textAlign.val === 'right'}
    class="lyric"
    role="presentation"
    style={styles}
    onwheel={handleWheel}
    onmousedown={handleLyricMouseDown}
    ontouchstart={handleLyricTouchStart}
    oncontextmenu={(event) => {
      event.stopPropagation()
      lyricMenu?.show(event.pageX, event.pageY)
    }}
  >
    <div class="pre lyric-space"></div>
    <div bind:this={domLyricText}></div>
    <div class="lyric-space"></div>
  </div>

  {#if !$lyricLines.length}
    <div class="lyric-empty" role="status">
      <p>{emptyMessage}</p>
    </div>
  {/if}

  {#if isStopScroll}
    <div transition:fade={{ duration: 150, delay: 5 }} class="skip">
      <div bind:this={domSkipLine} class="line"></div>
      <span class="label">{timeStr}</span>
      <Btn onmouseenter={handleSkipMouseEnter} onmouseleave={handleSkipMouseLeave} onclick={handleSkipPlay}>
        <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 1024 1024">
          <use xlink:href="#icon-play" />
        </svg>
      </Btn>
    </div>
  {/if}
  <LyricMenu bind:this={lyricMenu} />
</div>

<style lang="less">
  @unplay-color: color-mix(in srgb, var(--journal-muted) 68%, transparent);
  @unplay-font-color: color-mix(in srgb, var(--journal-muted) 62%, transparent);
  @played-color: var(--journal-accent);

  .lyric-wrap {
    position: relative;
    width: 100%;
    height: 100%;
    min-height: 0;
  }

  .lyric-options-btn {
    position: absolute;
    top: 4px;
    right: 4px;
    z-index: 3;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 28px;
    padding: 0 9px;
    font-family: var(--journal-serif);
    font-size: 12.5px;
    font-weight: 600;
    color: var(--journal-muted);
    cursor: pointer;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    transition:
      color 0.16s ease,
      border-color 0.16s ease,
      background-color 0.16s ease;

    &:hover {
      color: var(--journal-accent);
      border-color: var(--journal-line-strong);
      background-color: var(--journal-wash-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .lyric-empty {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
    pointer-events: none;

    p {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: 16px;
      color: var(--journal-muted);
      text-align: center;
    }
  }

  .lyric {
    position: relative;
    height: 100%;
    overflow: hidden;
    font-size: var(--play-detail-lrc-font-size, 16px);
    cursor: grab;
    /* stylelint-disable-next-line property-no-vendor-prefix */
    -webkit-mask-image: linear-gradient(transparent 0%, #fff 16%, #fff 84%, transparent 100%);
    mask-image: linear-gradient(transparent 0%, #fff 16%, #fff 84%, transparent 100%);

    &.draging {
      cursor: grabbing;
    }

    :global {
      .font-lrc {
        color: @unplay-color;
        word-break: normal;
        overflow-wrap: anywhere;
      }

      .line-content {
        // prettier-ignore
        padding: calc(var(--play-detail-lrc-font-size, 16px) / 1.7) 8% calc(var(--play-detail-lrc-font-size, 16px) / 1.7) 2Px;
        line-height: 1.45;
        color: @unplay-color;
        overflow-wrap: break-word;
        transition: 0.45s ease !important;
        transition-property: padding, transform, color !important;

        .extended {
          margin-top: 5px;
          font-size: 0.78em;
          line-height: 1.4;
          opacity: 0.88;
        }

        &.line-mode .font-lrc {
          transition: color 0.2s ease;
        }

        &.font-mode {
          color: @unplay-font-color;
        }

        &.line-mode.active .font-lrc,
        &.font-mode.played .font-lrc {
          color: @played-color;
          font-weight: 600;
        }

        &.line-mode.active .extended .font-lrc,
        &.font-mode.played .extended .font-lrc {
          color: var(--journal-ink);
          font-weight: 500;
        }

        &.font-mode .extended .font-lrc {
          transition: color 0.3s ease;
        }

        &.font-mode > .line > .font-lrc > span {
          font-size: 1em;
          background-color: @unplay-font-color;
          /* stylelint-disable-next-line value-no-vendor-prefix */
          background-image: -webkit-linear-gradient(top, @played-color, @played-color);
          background-image: linear-gradient(to bottom, @played-color, @played-color);
          background-repeat: no-repeat;
          /* stylelint-disable-next-line property-no-vendor-prefix */
          -webkit-background-clip: text;
          background-clip: text;
          background-size: 0 100%;
          -webkit-text-fill-color: transparent;
        }
      }
    }
  }

  .font-weight :global(.line-content) {
    font-weight: 700;
  }

  .lrc-active-zoom {
    :global(.line-content.active) {
      padding-top: calc(var(--play-detail-lrc-font-size, 16px) * 1.15);
      padding-bottom: calc(var(--play-detail-lrc-font-size, 16px) * 1.15);
      transform: scale(1.06);
    }

    &.text-left :global(.line-content) {
      padding-right: 12%;
      transform-origin: 0%;
    }
    &.text-center :global(.line-content) {
      padding-right: 6%;
      padding-left: 6%;
    }
    &.text-right :global(.line-content) {
      padding-left: 12%;
      transform-origin: 100%;
    }
  }

  .skip {
    position: absolute;
    top: calc(38% + var(--play-detail-lrc-font-size, 16px) + 4px);
    left: 0;
    width: 100%;
    pointer-events: none;

    .line {
      margin-right: 48px;
      border-top: 1px dashed var(--journal-accent);
      opacity: 0.45;
    }

    .label {
      position: absolute;
      top: -18px;
      right: 50px;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      color: var(--journal-accent);
    }

    :global(button) {
      position: absolute;
      top: 0;
      right: 4px;
      width: 30px;
      height: 30px;
      padding: 0;
      pointer-events: initial;
      transform: translateY(-50%);
      border-radius: 50%;
    }
  }

  .lyric-space {
    height: 46%;
  }
</style>
