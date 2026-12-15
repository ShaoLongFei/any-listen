<script lang="ts">
  import Portal from '@/components/base/Portal.svelte'
  import { appState } from '@/modules/app/store/state'
  import { onDomSizeChanged } from '@any-listen/web'
  import { type Snippet, tick } from 'svelte'
  import type { MouseEventHandler, TransitionEventHandler } from 'svelte/elements'

  let {
    visible = $bindable(),
    height,
    maxheight,
    btnel,
    children,
    onclose,
    onmouseenter,
    onmouseleave,
    ontransitionend,
  }: {
    visible: boolean
    height?: string
    maxheight?: number
    btnel: HTMLElement | null
    children: Snippet
    onclose?: () => void
    onmouseenter: MouseEventHandler<HTMLDivElement>
    onmouseleave: MouseEventHandler<HTMLDivElement>
    ontransitionend?: TransitionEventHandler<HTMLDivElement>
  } = $props()

  let domPopup = $state<HTMLDivElement | null>(null)
  let domContent = $state<HTMLDivElement | null>(null)
  let isShowTop = $state(false)
  let render = $state(false)
  let anim = $state(false)
  let popupStyle = $state('max-height: none; top: 0px; left: 0px; --arrow-left: 0px;')

  const arrowHeight = 9
  const arrowWidth = 8
  const sidePadding = 12
  const popupStyleObj = {
    maxHeight: 'none' as string | number,
    top: 0,
    left: 0,
    height: 'auto',
    '--arrow-left': 0,
  }
  const updateStyle = () => {
    popupStyle = `max-height: ${popupStyleObj.maxHeight}px; height: ${height ?? 'auto'}; top: ${popupStyleObj.top}px; left: ${popupStyleObj.left}px; --arrow-left: ${popupStyleObj['--arrow-left']}px;`
  }

  const cmpStyle = () => {
    if (!btnel || !domContent) return
    const rect = btnel.getBoundingClientRect()
    const maxHeight = document.body.clientHeight || window.innerHeight
    const elTop = rect.top - appState.rootOffsetY
    const bottomTopVal = elTop + rect.height
    const contentHeight = domContent.scrollHeight + arrowHeight + sidePadding
    if (bottomTopVal + contentHeight < maxHeight || (contentHeight > elTop && elTop <= maxHeight - bottomTopVal)) {
      isShowTop = false
      popupStyleObj.top = bottomTopVal + arrowHeight
      popupStyleObj.maxHeight = Math.max(80, maxHeight - bottomTopVal - arrowHeight - sidePadding)
    } else {
      isShowTop = true
      let maxContentHeight = Math.max(80, elTop - arrowHeight - sidePadding)
      const actualHeight = Math.min(contentHeight, maxContentHeight + arrowHeight + sidePadding)
      popupStyleObj.top = Math.max(sidePadding, elTop - actualHeight + sidePadding)
      popupStyleObj.maxHeight = maxContentHeight
    }
    if (maxheight && maxheight < popupStyleObj.maxHeight) {
      popupStyleObj.maxHeight = maxheight
    }
    if (height) popupStyleObj.height = height

    const maxWidth = (document.body.clientWidth || window.innerWidth) - sidePadding
    let center = domContent.clientWidth / 2
    let left = rect.left + rect.width / 2 - appState.rootOffsetX - center
    if (left < sidePadding) {
      center -= sidePadding - left
      left = sidePadding
    } else if (left + domContent.clientWidth > maxWidth) {
      let newLeft = Math.max(sidePadding, maxWidth - domContent.clientWidth)
      center = center + left - newLeft
      left = newLeft
    }
    popupStyleObj.left = left
    popupStyleObj['--arrow-left'] = Math.max(10, Math.min(domContent.clientWidth - 20, center - arrowWidth))
    updateStyle()
  }

  let closeTimer: number | null = null
  const clearCloseTimer = () => {
    if (closeTimer != null) {
      clearTimeout(closeTimer)
      closeTimer = null
    }
  }

  const requestClose = (restoreFocus = false) => {
    if (!visible) return
    visible = false
    onclose?.()
    if (restoreFocus && btnel?.isConnected) {
      requestAnimationFrame(() => btnel?.focus({ preventScroll: true }))
    }
  }

  const handleTransitionEnd: TransitionEventHandler<HTMLDivElement> = (event) => {
    if (!visible) {
      clearCloseTimer()
      render = false
    }
    ontransitionend?.(event)
  }

  const handleDocumentPointerDown = (event: PointerEvent) => {
    if (!visible) return
    const target = event.target as Node | null
    if (!target) return
    if (domPopup?.contains(target) || btnel?.contains(target)) return
    requestClose(false)
  }

  const handleDocumentKeydown = (event: KeyboardEvent) => {
    if (!visible || event.key !== 'Escape' || event.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    requestClose(true)
  }

  let isInited = false
  $effect(() => {
    clearCloseTimer()
    if (visible) {
      render = true
      let unsub: (() => void) | null = null
      let cancelled = false
      void tick().then(() => {
        if (cancelled || !domContent) return
        anim = true
        cmpStyle()
        if (isInited) domContent.focus({ preventScroll: true })
        unsub = onDomSizeChanged(domContent, () => {
          cmpStyle()
          if (!isInited) {
            setTimeout(() => {
              if (!cancelled && visible) domContent?.focus({ preventScroll: true })
            }, 60)
            isInited = true
          }
        })
      })
      return () => {
        cancelled = true
        unsub?.()
        if (!anim) render = false
      }
    }
    anim = false
    if (render) {
      closeTimer = window.setTimeout(() => {
        closeTimer = null
        if (!visible) render = false
      }, 200)
    }
    return () => {
      clearCloseTimer()
    }
  })
</script>

<svelte:document onpointerdowncapture={handleDocumentPointerDown} onkeydown={handleDocumentKeydown} />

{#if render}
  <Portal to="#root">
    <div
      bind:this={domPopup}
      class={['popup', { top: isShowTop, active: anim }]}
      style={popupStyle}
      inert={!anim}
      tabindex="-1"
      onclick={(e) => {
        e.stopPropagation()
      }}
      onkeydown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          requestClose(true)
        }
      }}
      role="dialog"
      {onmouseenter}
      {onmouseleave}
      ontransitionend={handleTransitionEnd}
    >
      <div bind:this={domContent} class="popup-content" tabindex="-1">
        {@render children()}
      </div>
    </div>
  </Portal>
{/if}

<style lang="less">
  .popup {
    position: absolute;
    z-index: 55;
    display: flex;
    max-width: calc(100vw - 24px);
    max-height: 280px;
    pointer-events: none;
    color: var(--journal-ink);
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-md);
    opacity: 0;
    transform: scale(0.94);
    transform-origin: 50% 0 0;
    transition:
      transform 0.16s ease,
      opacity 0.16s ease;

    &::before,
    &::after {
      position: absolute;
      left: var(--arrow-left);
      width: 0;
      height: 0;
      content: ' ';
      pointer-events: none;
    }

    &::before {
      top: -8px;
      border-right: 8px solid transparent;
      border-bottom: 8px solid var(--journal-line);
      border-left: 8px solid transparent;
    }

    &::after {
      top: -7px;
      border-right: 8px solid transparent;
      border-bottom: 8px solid var(--journal-surface);
      border-left: 8px solid transparent;
    }

    &.active {
      pointer-events: initial;
      opacity: 1;
      transform: scale(1);
    }

    &.top {
      transform-origin: 50% 100% 0;

      &::before {
        top: 100%;
        border-top: 8px solid var(--journal-line);
        border-bottom: none;
      }

      &::after {
        top: calc(100% - 1px);
        border-top: 8px solid var(--journal-surface);
        border-bottom: none;
      }
    }
  }

  .popup-content {
    min-height: 0;
    padding: 10px;
    outline: none;
  }

  @media (forced-colors: active) {
    .popup {
      border: 1px solid ButtonText;
    }
  }
</style>
