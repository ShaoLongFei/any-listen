<script lang="ts" module>
  export interface DropdownMenuItem {
    key: string
    label: string
    icon?: string
    disabled?: boolean
    onclick?: (item: DropdownMenuItem) => void
  }
  // null 表示分隔线
  export type DropdownMenu = ReadonlyArray<DropdownMenuItem | null>
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'
  import PopupBtn from './PopupBtn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'

  const {
    trigger,
    menu = [],
    autoshow = true,
    'aria-label': arialabel,
    onvisible,
  }: {
    trigger: Snippet
    menu?: DropdownMenu
    autoshow?: boolean
    'aria-label': string
    onvisible?: (visible: boolean) => void
  } = $props()

  let popup: ReturnType<typeof PopupBtn> | undefined = $state()
  let menuEl = $state<HTMLDivElement | null>(null)

  const handleClick = (item: DropdownMenuItem) => {
    popup?.hide()
    item.onclick?.(item)
  }

  const handleKeydown = (event: KeyboardEvent) => {
    if (!menuEl) return
    const items = Array.from(menuEl.querySelectorAll<HTMLButtonElement>('button.menu-item:not(:disabled)'))
    if (!items.length) return
    const idx = items.indexOf(document.activeElement as HTMLButtonElement)
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault()
        items[(idx + 1) % items.length]?.focus()
        break
      case 'ArrowUp':
        event.preventDefault()
        items[(idx - 1 + items.length) % items.length]?.focus()
        break
      case 'Home':
        event.preventDefault()
        items[0]?.focus()
        break
      case 'End':
        event.preventDefault()
        items[items.length - 1]?.focus()
        break
    }
  }
</script>

<PopupBtn bind:this={popup} btncls {autoshow} aria-label={arialabel} {onvisible}>
  {@render trigger()}
  {#snippet content()}
    <div bind:this={menuEl} class="menu" role="menu" tabindex="-1" onkeydown={handleKeydown}>
      {#each menu as item, idx (item?.key ?? `hr_${idx}`)}
        {#if item}
          <button
            type="button"
            class="menu-item"
            role="menuitem"
            disabled={item.disabled}
            aria-label={item.label}
            data-ignore-tip
            onclick={() => {
              handleClick(item)
            }}
          >
            {#if item.icon}
              <SvgIcon name={item.icon} />
            {:else}
              <span class="icon-placeholder"></span>
            {/if}
            <span class="label">{item.label}</span>
          </button>
        {:else}
          <span class="hr" role="separator"></span>
        {/if}
      {/each}
    </div>
  {/snippet}
</PopupBtn>

<style lang="less">
  .menu {
    display: flex;
    flex-flow: column nowrap;
    min-width: 140px;
    margin: -6px;
    font-size: 13px;
  }
  .menu-item {
    display: flex;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: center;
    min-height: 32px;
    padding: 6px 10px;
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

    :global(svg) {
      flex: none;
      width: 1.15em;
      height: 1.15em;
    }

    .icon-placeholder {
      flex: none;
      width: 1.15em;
      height: 1.15em;
    }

    .label {
      .mixin-ellipsis-1();
    }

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
    margin: 4px 6px;
    border-top: 1px solid var(--journal-line);
  }
</style>
