<script lang="ts">
  import { progress } from '@/modules/player/reactive.svelte'
  import { onActivePlayProgressTransition } from '@/modules/player/shared'
  import { playerState } from '@/modules/player/store/state'
  import { getBufferedFraction } from '@/plugins/player'
  import { actions } from '@/shared/actions'
  import { t } from '@/plugins/i18n'
  import { onMount } from 'svelte'
  const msEvent = {
    isMsDown: false,
    msDownX: 0,
    msDownProgress: 0,
  }
  let domProgress: HTMLDivElement
  let dragging = $state(false)
  let isActiveTransition = $state(false)
  let dragProgress = $state(0)
  let bufferedProgress = $state(0)

  let displayProgress = $derived(dragging ? dragProgress : ($progress.progress || 0))

  $effect(() => {
    void $progress.progress
    bufferedProgress = getBufferedFraction()
  })

  const handleDown = (clientX: number, offsetX: number) => {
    msEvent.isMsDown = true
    msEvent.msDownX = clientX

    const width = domProgress.clientWidth || 1
    let val = offsetX / width
    if (val < 0) val = 0
    if (val > 1) val = 1

    dragProgress = msEvent.msDownProgress = val
    dragging = true
  }
  const handleMsUp = () => {
    if (msEvent.isMsDown) setProgress(dragProgress * playerState.progress.maxPlayTime)
    msEvent.isMsDown = false
    dragging = false
  }
  const handleCancelDrag = () => {
    if (!msEvent.isMsDown && !dragging) return
    msEvent.isMsDown = false
    dragging = false
  }
  const handleMove = (clientX: number) => {
    dragging ||= true

    const width = domProgress.clientWidth || 1
    let next = msEvent.msDownProgress + (clientX - msEvent.msDownX) / width
    if (next > 1) next = 1
    else if (next < 0) next = 0
    dragProgress = next
  }
  const handleMsMove = (event: MouseEvent) => {
    if (!msEvent.isMsDown) return
    handleMove(event.clientX)
  }
  const handleTouchMove = (event: TouchEvent) => {
    if (event.changedTouches.length) {
      if (!msEvent.isMsDown) return
      event.preventDefault()
      const touch = event.changedTouches[0]
      handleMove(touch.clientX)
    }
  }
  const handleMsDown = (event: MouseEvent) => {
    const rect = (event.currentTarget as HTMLDivElement).getBoundingClientRect()
    handleDown(event.clientX, event.clientX - rect.left)
  }
  const handleTouchDown = (event: TouchEvent) => {
    if (event.changedTouches.length) {
      event.preventDefault()
      const touch = event.changedTouches[0]
      let offsetX = touch.clientX - (event.currentTarget as HTMLDivElement).getBoundingClientRect().left
      handleDown(touch.clientX, offsetX)
    }
  }
  const handleKeydown = (event: KeyboardEvent) => {
    const maxTime = playerState.progress.maxPlayTime
    if (!maxTime) return
    const curTime = ($progress.progress || 0) * maxTime
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        event.preventDefault()
        event.stopPropagation()
        setProgress(Math.max(0, curTime - 5))
        break
      case 'ArrowRight':
      case 'ArrowUp':
        event.preventDefault()
        event.stopPropagation()
        setProgress(Math.min(maxTime, curTime + 5))
        break
      case 'Home':
        event.preventDefault()
        event.stopPropagation()
        setProgress(0)
        break
      case 'End':
        event.preventDefault()
        event.stopPropagation()
        setProgress(maxTime)
        break
    }
  }

  const handleTransitionend = () => {
    isActiveTransition = false
  }

  onMount(() => {
    document.addEventListener('mousemove', handleMsMove)
    document.addEventListener('touchmove', handleTouchMove, { passive: false })
    document.addEventListener('mouseup', handleMsUp)
    document.addEventListener('touchend', handleMsUp)
    document.addEventListener('touchcancel', handleCancelDrag)
    window.addEventListener('blur', handleCancelDrag)
    const unsub = onActivePlayProgressTransition(() => {
      isActiveTransition = true
    })
    return () => {
      document.removeEventListener('mousemove', handleMsMove)
      document.removeEventListener('touchmove', handleTouchMove)
      document.removeEventListener('mouseup', handleMsUp)
      document.removeEventListener('touchend', handleMsUp)
      document.removeEventListener('touchcancel', handleCancelDrag)
      window.removeEventListener('blur', handleCancelDrag)
      unsub()
    }
  })

  const setProgress = (num: number) => {
    actions.exec('player.seekTo', num)
  }
</script>

<div class="progress-wrap" class:dragging>
  <div class="progress">
    <div
      class="progress-bar progress-bar-buffered"
      style={`transform: scaleX(${bufferedProgress})`}
    ></div>
    <div
      class="progress-bar progress-bar2"
      class:bar-transition={isActiveTransition && !dragging}
      style={`transform: scaleX(${$progress.progress || 0})`}
      ontransitionend={handleTransitionend}
    ></div>
    <div class:show={dragging} class="progress-bar progress-bar3" style={`transform: scaleX(${dragProgress || 0})`}></div>
  </div>
  <div class="progress-thumb" style:left={`${Math.min(1, Math.max(0, displayProgress)) * 100}%`} aria-hidden="true"></div>
  <div
    role="slider"
    tabindex="0"
    aria-label={$t('player__progress_bar')}
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(displayProgress * 100)}
    bind:this={domProgress}
    class="progress-mask"
    onmousedown={handleMsDown}
    ontouchstart={handleTouchDown}
    onkeydown={handleKeydown}
  ></div>
</div>

<style lang="less">
  .progress-wrap {
    position: relative;
    display: flex;
    align-items: center;
    width: 100%;
    height: 100%;

    &:hover,
    &.dragging,
    &:focus-within {
      .progress-thumb {
        opacity: 1;
        transform: translate(-50%, -50%) scale(1);
      }
    }
  }

  .progress {
    position: relative;
    width: 100%;
    height: 4px;
    overflow: hidden;
    background-color: var(--journal-line);
    border: 1px solid transparent;
    border-radius: 999px;
    transition: background-color 0.16s ease;
  }

  .progress-mask {
    position: absolute;
    inset: 0;
    cursor: pointer;
    border-radius: var(--journal-radius-sm);

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }

  .progress-bar {
    position: absolute;
    inset: 0;
    transform-origin: 0 50%;
  }

  .progress-bar-buffered {
    background: color-mix(in srgb, var(--journal-accent) 26%, transparent);
    pointer-events: none;
    will-change: transform;
  }

  .progress-bar2 {
    background: var(--journal-progress-gradient);
    will-change: transform;
  }

  .progress-bar3 {
    background: var(--journal-accent-hover);
    opacity: 0;
    transition: opacity 0.14s ease;
    &.show {
      opacity: 0.72;
    }
  }

  .progress-thumb {
    position: absolute;
    top: 50%;
    left: 0;
    width: 12px;
    height: 12px;
    pointer-events: none;
    background-color: var(--journal-surface);
    border: 2px solid var(--journal-accent);
    border-radius: 50%;
    box-shadow: var(--journal-accent-glow);
    opacity: 0;
    transform: translate(-50%, -50%) scale(0.75);
    transition:
      opacity 0.14s ease,
      transform 0.14s ease;
  }

  .bar-transition {
    transition-timing-function: ease-out;
    transition-duration: 0.2s;
    transition-property: transform;
  }

  @media (pointer: coarse) {
    .progress-thumb {
      opacity: 1;
      transform: translate(-50%, -50%) scale(1);
    }
  }

  @media (forced-colors: active) {
    .progress {
      border: 1px solid CanvasText;
      background-color: Canvas;
    }
    .progress-bar2 {
      background-color: Highlight;
    }
    .progress-thumb {
      opacity: 1;
      background-color: Highlight;
      border-color: CanvasText;
    }
  }
</style>
