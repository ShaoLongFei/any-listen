<script lang="ts" module>
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const modalCounts = new Map<Element, number>()
</script>

<script lang="ts">
  import { fly } from 'svelte/transition'
  import Portal from '@/components/base/Portal.svelte'
  import { t } from '@/plugins/i18n'
  import { type Snippet, onMount, tick } from 'svelte'
  import { MODAL_CLASSNAMES } from '@/shared/constants'
  import { domClick } from '@/shared/compositions/click.svelte'
  import { windowDarg } from '@/shared/browser/widnow.svelte'
  let {
    visible = $bindable(),
    closebtn = true,
    bgclose = true,
    keyclose = true,
    teleport = '#root',
    maxwidth = '76%',
    minwidth = '320px',
    maxheight = '76%',
    minheight,
    width = 'auto',
    height = 'auto',
    title,
    onafterleave,
    onclose,
    children,
  }: {
    visible: boolean
    closebtn?: boolean
    bgclose?: boolean
    keyclose?: boolean
    teleport?: string | HTMLElement
    maxwidth?: string
    minwidth?: string
    maxheight?: string
    width?: string
    height?: string
    title?: string
    minheight?: string
    onclose?: (() => void) | (() => boolean | undefined | Promise<boolean | undefined>)
    onafterleave?: () => void
    children: Snippet
  } = $props()

  let domContainer: HTMLElement | null = $state(null)
  let headerEl: HTMLElement | null = $state(null)

  let contentStyle = $derived(
    `max-width: ${maxwidth}; min-width: ${minwidth}; max-height: ${maxheight}; width: ${width}; height: ${height};`
  )

  const close = async () => {
    const result = onclose?.()
    if (result === false || (result instanceof Promise && (await result) === false)) return
    visible = false
  }
  let parentNode: HTMLElement | null = null
  let prevFocusedNode: HTMLElement | null = null
  const handleShowChange = async (val: boolean) => {
    if (val) {
      await tick()
      if (!domContainer) return
      parentNode = domContainer.parentNode as HTMLElement
      let modalCount = (modalCounts.get(parentNode) || 0) + 1
      modalCounts.set(parentNode, modalCount)
      if (modalCount == 1) parentNode.classList.add(MODAL_CLASSNAMES.modal)
      prevFocusedNode = document.activeElement as HTMLElement | null
      ;(domContainer.querySelector('.content') as HTMLDivElement | null)?.focus({ preventScroll: true })
    } else {
      if (parentNode) {
        let modalCount = (modalCounts.get(parentNode) || 0) - 1
        if (modalCount <= 0) {
          parentNode.classList.remove(MODAL_CLASSNAMES.modal)
          modalCounts.delete(parentNode)
        } else modalCounts.set(parentNode, modalCount)
      }
      if (prevFocusedNode?.isConnected) {
        prevFocusedNode.focus({ preventScroll: true })
      }
      prevFocusedNode = null
    }
  }
  const handleAfterLeave = () => {
    onafterleave?.()
  }

  let preVisible = visible
  $effect(() => {
    if (preVisible == visible) return
    preVisible = visible
    void handleShowChange(preVisible)
  })
  onMount(() => {
    return () => {
      if (preVisible) {
        void handleShowChange(false)
      }
    }
  })
</script>

{#snippet header()}
  {#if title}
    <h3>{title}</h3>
  {/if}
  <span class="space"></span>
  {#if closebtn}
    <button class="no-drag close-btn" type="button" onclick={close} aria-label={$t('btn_close')}>
      <svg version="1.1" xmlns="http://www.w3.org/2000/svg" height="100%" viewBox="0 0 212.982 212.982">
        <use xlink:href="#icon-delete" />
      </svg>
    </button>
  {/if}
{/snippet}

<Portal to={teleport}>
  {#if visible}
    <div
      role="presentation"
      bind:this={domContainer}
      class="modal"
      transition:fly={{ y: -16, duration: 160 }}
      class:filter={teleport == '#root'}
      {@attach domClick(() => {
        if (bgclose) void close()
      })}
      onoutroend={handleAfterLeave}
      onoutrostart={import.meta.env.VITE_IS_DESKTOP
        ? () => {
            headerEl?.classList.remove('drag')
          }
        : undefined}
      onintroend={import.meta.env.VITE_IS_DESKTOP
        ? () => {
            headerEl?.classList.add('drag')
          }
        : undefined}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        class="content"
        tabindex="-1"
        style={contentStyle}
        style:min-height={minheight}
        onclick={(e) => {
          e.stopPropagation()
        }}
        onkeydown={(e) => {
          if (e.key == 'Escape' && !e.isComposing && keyclose) {
            e.preventDefault()
            e.stopPropagation()
            void close()
          }
        }}
      >
        {#if title || closebtn}
          {#if import.meta.env.VITE_IS_DESKTOP}
            <header class="header" class:compact={!title} bind:this={headerEl}>
              {@render header()}
            </header>
          {/if}
          {#if import.meta.env.VITE_IS_WEB}
            <header class="header" class:compact={!title} {@attach windowDarg}>
              {@render header()}
            </header>
          {/if}
        {/if}
        {@render children()}
      </div>
    </div>
  {/if}
</Portal>

<style lang="less">
  .modal {
    position: absolute;
    inset: 0;
    z-index: 99;
    display: grid;
    place-items: center center;
    padding: 16px;
    background-color: var(--journal-overlay-scrim);
    contain: strict;
  }

  .content {
    position: relative;
    z-index: 100;
    display: flex;
    flex-flow: column nowrap;
    min-height: 200px;
    max-width: calc(100vw - 32px);
    overflow: hidden;
    color: var(--journal-ink);
    outline: none;
    background-color: var(--journal-modal-glass);
    backdrop-filter: blur(var(--journal-glass-blur));
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-lg);
    box-shadow: var(--journal-shadow-lg);
  }

  .header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    min-height: 36px;
    padding-left: 14px;
    background-color: var(--journal-side);
    border-bottom: 1px solid var(--journal-line);

    &.compact {
      min-height: 28px;
      padding-left: 8px;
    }

    h3 {
      font-size: 13px;
      font-weight: 600;
      color: var(--journal-ink);
      .mixin-ellipsis-1();
    }

    .space {
      flex: auto;
    }

    .close-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 100%;
      min-height: 28px;
      padding: 0;
      color: var(--journal-muted);
      cursor: pointer;
      background-color: transparent;
      border: none;
      transition:
        background-color 0.16s ease,
        color 0.16s ease;

      svg {
        width: 10px;
        height: 10px;
      }

      &:hover {
        color: var(--journal-ink);
        background-color: var(--journal-wash-soft);
      }
      &:active {
        color: var(--journal-accent);
        background-color: var(--journal-wash);
      }
      &:focus-visible {
        outline: 2px solid var(--journal-focus);
        outline-offset: -2px;
      }
    }
  }

  @media (max-width: 650px) {
    .modal {
      padding: 10px;
    }

    .content {
      max-width: calc(100vw - 20px) !important;
      min-width: min(300px, calc(100vw - 20px)) !important;
      max-height: 86vh !important;
    }
  }

  @media (forced-colors: active) {
    .content {
      border: 2px solid CanvasText;
    }
  }
</style>
