<script lang="ts" module>
  export type MenuItem<T extends string> = Readonly<{ action: T; label: string; disabled?: boolean }>
  export type MenuList<T extends string> = Readonly<Array<MenuItem<T> | null>>
  export interface Position {
    x: number
    y: number
  }
</script>

<script lang="ts" generics="T extends string = string">
  import { menuLocaltion } from '@/shared/compositions/menuLocaltion.svelte'
  import Portal from './Portal.svelte'
  import { tick } from 'svelte'

  type _Menus = MenuList<T>
  let render = $state(false)
  let anim = $state(false)
  let domMenu = $state<HTMLDivElement | null>(null)

  let {
    visible = $bindable(false),
    location = { x: 0, y: 0 },
    menus = [],
    onhide,
    onclick,
  }: {
    visible: boolean
    location: Position
    menus: _Menus
    onhide?: () => void
    onclick?: (val: NonNullable<_Menus[number]>) => void
  } = $props()

  let prevFocusedNode: HTMLElement | null = null
  let shouldRestoreFocus = false
  let closeTimer: number | null = null

  const clearCloseTimer = () => {
    if (closeTimer != null) {
      clearTimeout(closeTimer)
      closeTimer = null
    }
  }

  const restoreFocusIfAppropriate = () => {
    const target = prevFocusedNode
    prevFocusedNode = null
    if (!shouldRestoreFocus || !target?.isConnected) return
    requestAnimationFrame(() => {
      const active = document.activeElement
      if (!active || active === document.body || active === document.documentElement || domMenu?.contains(active)) {
        target.focus({ preventScroll: true })
      }
    })
  }

  const onHide = (restoreFocus = false) => {
    shouldRestoreFocus = restoreFocus
    visible = false
    onhide?.()
  }

  const menuClick = (item: NonNullable<_Menus[number]>) => {
    if (item.disabled) return
    shouldRestoreFocus = true
    visible = false
    onclick?.(item)
    onhide?.()
  }

  const handleKeydown = (event: KeyboardEvent) => {
    if (!domMenu) return
    const items = Array.from(domMenu.querySelectorAll<HTMLButtonElement>('button.menu-item:not(:disabled)'))
    switch (event.key) {
      case 'Escape':
        event.preventDefault()
        event.stopPropagation()
        onHide(true)
        break
      case 'Tab':
        onHide(false)
        break
      case 'ArrowDown': {
        if (!items.length) return
        event.preventDefault()
        const idx = items.indexOf(document.activeElement as HTMLButtonElement)
        items[(idx + 1) % items.length]?.focus()
        break
      }
      case 'ArrowUp': {
        if (!items.length) return
        event.preventDefault()
        const idx = items.indexOf(document.activeElement as HTMLButtonElement)
        items[(idx - 1 + items.length) % items.length]?.focus()
        break
      }
      case 'Home':
        if (items.length) {
          event.preventDefault()
          items[0]?.focus()
        }
        break
      case 'End':
        if (items.length) {
          event.preventDefault()
          items[items.length - 1]?.focus()
        }
        break
    }
  }

  $effect(() => {
    clearCloseTimer()
    if (visible) {
      prevFocusedNode = document.activeElement as HTMLElement | null
      shouldRestoreFocus = false
      render = true
      void tick().then(() => {
        if (visible) anim = true
      })
      return
    }
    anim = false
    restoreFocusIfAppropriate()
    if (render) {
      closeTimer = window.setTimeout(() => {
        closeTimer = null
        if (!visible) render = false
      }, 180)
    }
    return () => {
      clearCloseTimer()
    }
  })
</script>

{#if render}
  <Portal to="#root">
    <div
      bind:this={domMenu}
      {@attach menuLocaltion({
        reactives: {
          get visible() {
            return anim
          },
          get location() {
            return location
          },
        },
        onHide,
      })}
      class="menu"
      role="menu"
      tabindex="-1"
      inert={!anim}
      onkeydown={handleKeydown}
      ontransitionend={() => {
        if (!visible) {
          clearCloseTimer()
          render = false
        }
      }}
    >
      {#each menus as item, idx (item?.action ?? idx)}
        {#if item}
          <button
            type="button"
            class="menu-item"
            role="menuitem"
            disabled={item.disabled}
            tabindex="0"
            aria-label={item.label}
            data-ignore-tip
            onclick={(event) => {
              event.stopPropagation()
              menuClick(item)
            }}
          >
            {item.label}
          </button>
        {:else}
          <span class="hr" role="separator"></span>
        {/if}
      {/each}
    </div>
  </Portal>
{/if}

<style lang="less">
  .menu {
    position: absolute;
    z-index: 60;
    display: flex;
    flex-flow: column nowrap;
    min-width: 156px;
    max-width: min(280px, calc(100vw - 16px));
    max-height: calc(100vh - 16px);
    padding: 4px;
    overflow-y: auto;
    font-size: 13px;
    color: var(--journal-ink);
    outline: none;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-md);
    opacity: 0;
    transform: scale(0.95);
    transform-origin: 0 0 0;
    transition:
      transform 0.14s ease,
      opacity 0.14s ease;
  }

  .menu-item {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: 32px;
    padding: 0 12px;
    line-height: 1.35;
    color: var(--journal-ink);
    text-align: left;
    cursor: pointer;
    background-color: transparent;
    border: none;
    border-radius: var(--journal-radius-sm);
    transition:
      background-color 0.14s ease,
      color 0.14s ease,
      opacity 0.14s ease;
    .mixin-ellipsis-1();

    &:hover:not(:disabled),
    &:focus-visible {
      color: var(--journal-accent);
      background-color: var(--journal-wash-soft);
      outline: none;
    }

    &:active:not(:disabled) {
      background-color: var(--journal-wash);
    }

    &:disabled {
      cursor: not-allowed;
      opacity: 0.42;
    }
  }

  .hr {
    display: block;
    margin: 4px 6px;
    border-top: 1px solid var(--journal-line);
  }

  @media (pointer: coarse) {
    .menu-item {
      min-height: 38px;
    }
  }

  @media (forced-colors: active) {
    .menu {
      border: 1px solid ButtonText;
    }
    .menu-item:hover:not(:disabled),
    .menu-item:focus-visible {
      background-color: Highlight;
      color: HighlightText;
    }
  }
</style>
