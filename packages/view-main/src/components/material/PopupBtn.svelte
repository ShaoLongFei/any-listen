<script lang="ts">
  import type { Snippet } from 'svelte'
  import Popup from '@/components/base/Popup.svelte'
  import type { WheelEventHandler } from 'svelte/elements'
  const {
    autoshow = true,
    children,
    content,
    onwheel,
    'aria-label': arialabel,
    debug,
    height,
    maxheight,
    ontransitionend,
    onvisible,
    btncls,
  }: {
    children: Snippet
    content: Snippet
    btncls?: boolean
    debug?: boolean
    height?: string
    maxheight?: number
    onwheel?: WheelEventHandler<HTMLButtonElement>
    autoshow?: boolean
    'aria-label': string
    ontransitionend?: (visible: boolean) => void
    onvisible?: (visible: boolean) => void
  } = $props()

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
    if (visible) {
      visible = false
      onvisible?.(false)
    } else {
      visible = true
      onvisible?.(true)
    }
  }

  const handlMsEnter = () => {
    clearTimer()
    if (visible) return
    timeout = window.setTimeout(() => {
      timeout = null
      visible = true
      onvisible?.(visible)
    }, 100)
  }
  const handlMsLeave = () => {
    if (debug) return
    clearTimer()
    if (!visible) return
    timeout = window.setTimeout(() => {
      timeout = null
      visible = false
      onvisible?.(visible)
    }, 140)
  }

  export const hide = () => {
    clearTimer()
    if (!visible) return
    visible = false
    onvisible?.(false)
  }
</script>

<button
  bind:this={domBtn}
  type="button"
  class="container"
  class:btn={btncls}
  aria-haspopup="dialog"
  aria-expanded={visible}
  onclick={handleShowPopup}
  onmouseenter={() => {
    if (!autoshow || window.matchMedia?.('(hover: none)').matches) return
    handlMsEnter()
  }}
  onmouseleave={() => {
    if (!autoshow || window.matchMedia?.('(hover: none)').matches) return
    handlMsLeave()
  }}
  aria-label={arialabel}
  {onwheel}
>
  {@render children()}
  <Popup
    bind:visible
    {height}
    {maxheight}
    btnel={domBtn}
    onclose={() => {
      clearTimer()
      onvisible?.(false)
    }}
    ontransitionend={() => {
      ontransitionend?.(visible)
    }}
    onmouseenter={() => {
      if (autoshow) handlMsEnter()
    }}
    onmouseleave={() => {
      if (autoshow) handlMsLeave()
    }}
  >
    {@render content()}
  </Popup>
</button>

<style lang="less">
  .container {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    background-color: transparent;
    border: none;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
      border-radius: var(--journal-radius-sm);
    }

    &.btn {
      flex: none;
      width: var(--size, 1.85rem);
      height: var(--size, 1.85rem);
      padding: 0.28em;
      font-size: 14px;
      color: var(--btn-font, var(--journal-ink));
      background-color: var(--journal-surface);
      border: 1px solid var(--journal-line);
      border-radius: var(--journal-radius-sm);
      transition:
        background-color 0.16s ease,
        border-color 0.16s ease,
        opacity 0.16s ease;

      &:hover {
        background-color: var(--journal-side);
        border-color: var(--journal-line-strong);
      }
      &:active {
        background-color: var(--journal-wash);
      }

      :global(svg) {
        width: 100%;
        height: 100%;
      }
    }
  }
</style>
