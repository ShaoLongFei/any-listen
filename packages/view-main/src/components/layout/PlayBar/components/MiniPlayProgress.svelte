<script lang="ts">
  import Popup from '@/components/base/Popup.svelte'
  import PlayerProgressBar from '@/components/common/PlayerProgressBar.svelte'
  import { duration, progress } from '@/modules/player/reactive.svelte'
  import { t } from '@/plugins/i18n'

  let visibleProgress = $state(false)
  let visible = $state(false)
  let domBtn = $state<HTMLElement | null>(null)
  let timeout: number | null = null

  const clearTimer = () => {
    if (timeout) {
      clearTimeout(timeout)
      timeout = null
    }
  }

  const handleShowPopup = (evt: MouseEvent) => {
    evt.stopPropagation()
    clearTimer()
    visible = !visible
    if (visible) visibleProgress = true
  }

  const handlMsEnter = () => {
    clearTimer()
    if (visible) return
    timeout = window.setTimeout(() => {
      timeout = null
      visible = true
      visibleProgress = true
    }, 120)
  }

  const handlMsLeave = () => {
    clearTimer()
    if (!visible) return
    timeout = window.setTimeout(() => {
      timeout = null
      visible = false
    }, 140)
  }

  const handleTranEnd = () => {
    if (visible) return
    visibleProgress = false
  }
</script>

<button
  type="button"
  class="content"
  aria-label={$t('player__progress_bar')}
  aria-haspopup="dialog"
  aria-expanded={visible}
  onclick={handleShowPopup}
  onmouseenter={handlMsEnter}
  onmouseleave={handlMsLeave}
>
  <span bind:this={domBtn} class="time-content">
    <span>{$progress.nowPlayTimeStr}</span>
    <span class="dv">/</span>
    <span>{$duration.label}</span>
  </span>
  <Popup
    bind:visible
    btnel={domBtn}
    onclose={() => {
      clearTimer()
      visibleProgress = false
    }}
    onmouseenter={handlMsEnter}
    onmouseleave={handlMsLeave}
    ontransitionend={handleTranEnd}
  >
    <div class="popup-progress">
      {#if visibleProgress}
        <PlayerProgressBar />
      {/if}
    </div>
  </Popup>
</button>

<style lang="less">
  .content {
    position: relative;
    flex: none;
    padding: 3px 6px;
    background-color: transparent;
    border: 1px solid transparent;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      background-color 0.16s ease,
      color 0.16s ease;

    &:hover {
      background-color: var(--journal-wash-soft);
      .time-content {
        color: var(--journal-ink);
      }
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }

  .time-content {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 12px;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--journal-muted);
  }

  .dv {
    opacity: 0.65;
  }

  .popup-progress {
    position: relative;
    width: min(300px, calc(100vw - 48px));
    height: 18px;
    margin: 2px 4px;
  }
</style>
