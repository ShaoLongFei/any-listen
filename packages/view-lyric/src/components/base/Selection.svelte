<script lang="ts" generics="T, K extends keyof T">
  import { tick } from 'svelte'

  let {
    value = $bindable(),
    list,
    itemkey,
    itemname,
    disabled = false,
    placeholder = '',
    'aria-label': arialabel,
    onchange,
  }: {
    value: T[K]
    list: T[]
    itemkey: K
    itemname: keyof T
    disabled?: boolean
    placeholder?: string
    'aria-label'?: string
    onchange?: (val: T[K]) => void
  } = $props()

  let domRoot: HTMLDivElement
  let domBtn: HTMLButtonElement
  let domList: HTMLDivElement | undefined = $state()
  let visible = $state(false)
  let openAbove = $state(false)
  let highlightedIndex = $state(-1)
  let optionEls = $state<Array<HTMLButtonElement | null>>([])

  let activeIndex = $derived.by(() => {
    if (value == null) return -1
    return list.findIndex((l) => l[itemkey] == value)
  })
  let label = $derived.by(() => {
    if (value == null) return placeholder
    const item = list[activeIndex]
    if (!item) return placeholder
    return String(item[itemname] ?? '')
  })

  const computeDirection = () => {
    if (!domBtn) return
    const rect = domBtn.getBoundingClientRect()
    const spaceBelow = window.innerHeight - rect.bottom - 16
    const spaceAbove = rect.top - 16
    const panelHeight = Math.min(domList?.scrollHeight ?? 220, 240)
    openAbove = spaceBelow < panelHeight && spaceAbove > spaceBelow
  }

  const openList = async () => {
    if (disabled) return
    visible = true
    highlightedIndex = activeIndex >= 0 ? activeIndex : 0
    await tick()
    computeDirection()
    const activeItem = domList?.children[Math.max(0, highlightedIndex)] as HTMLElement | undefined
    if (activeItem && domList) {
      domList.scrollTop = Math.max(0, activeItem.offsetTop - domList.clientHeight * 0.35)
    }
    optionEls[Math.max(0, highlightedIndex)]?.focus()
  }

  const closeList = (restoreFocus = false) => {
    if (!visible) return
    visible = false
    if (restoreFocus && domBtn?.isConnected) {
      domBtn.focus()
    }
  }

  const toggleList = () => {
    if (visible) {
      closeList(true)
    } else {
      void openList()
    }
  }

  const handleDocumentPointerDown = (event: PointerEvent) => {
    if (!visible) return
    if (domRoot && domRoot.contains(event.target as Node)) return
    closeList(false)
  }

  const handleSelect = (item: T) => {
    const changed = item[itemkey] !== value
    value = item[itemkey]
    if (changed) onchange?.(value)
    closeList(true)
  }

  const handleTriggerKeydown = (event: KeyboardEvent) => {
    if (disabled) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      void openList()
    }
  }

  const handleListKeydown = (event: KeyboardEvent) => {
    if (!visible || !list.length) return
    switch (event.key) {
      case 'Escape':
        event.preventDefault()
        event.stopPropagation()
        closeList(true)
        break
      case 'Tab':
        closeList(false)
        break
      case 'ArrowDown':
        event.preventDefault()
        highlightedIndex = (highlightedIndex + 1) % list.length
        optionEls[highlightedIndex]?.focus()
        break
      case 'ArrowUp':
        event.preventDefault()
        highlightedIndex = (highlightedIndex - 1 + list.length) % list.length
        optionEls[highlightedIndex]?.focus()
        break
      case 'Home':
        event.preventDefault()
        highlightedIndex = 0
        optionEls[0]?.focus()
        break
      case 'End':
        event.preventDefault()
        highlightedIndex = list.length - 1
        optionEls[highlightedIndex]?.focus()
        break
      case 'Enter':
      case ' ':
        event.preventDefault()
        if (highlightedIndex >= 0 && highlightedIndex < list.length) {
          handleSelect(list[highlightedIndex])
        }
        break
    }
  }
</script>

<div bind:this={domRoot} class={['select', { active: visible, above: openAbove, disabled }]}>
  <button
    bind:this={domBtn}
    type="button"
    class="button"
    {disabled}
    aria-haspopup="listbox"
    aria-expanded={visible}
    aria-label={arialabel}
    onclick={toggleList}
    onkeydown={handleTriggerKeydown}
  >
    <span class="label" class:placeholder={!label || label === placeholder && activeIndex === -1}>{label}</span>
    <span class="icon" aria-hidden="true">
      <svg version="1.1" xmlns="http://www.w3.org/2000/svg" height="100%" viewBox="0 0 451.847 451.847">
        <use xlink:href="#icon-down" />
      </svg>
    </span>
  </button>
  {#if visible}
    <div
      bind:this={domList}
      class="list scroll"
      role="listbox"
      aria-label={arialabel}
      tabindex="-1"
      onkeydown={handleListKeydown}
    >
      {#each list as item, idx (item[itemkey])}
        {@const isSelected = item[itemkey] == value}
        <button
          bind:this={optionEls[idx]}
          type="button"
          role="option"
          aria-selected={isSelected}
          class="list-item"
          class:active={isSelected}
          onclick={() => {
            handleSelect(item)
          }}
        >
          <span class="item-label">{itemname ? item[itemname] : item}</span>
          {#if isSelected}
            <span class="check" aria-hidden="true">✓</span>
          {/if}
        </button>
      {/each}
    </div>
  {/if}
</div>
<svelte:document onpointerdowncapture={handleDocumentPointerDown} />

<style lang="less">
  @selection-height: 34px;

  .select {
    position: relative;
    display: inline-block;
    width: var(--selection-width, 280px);
    max-width: 100%;
    font-size: 13px;

    &.disabled {
      opacity: 0.48;
      .button {
        cursor: not-allowed;
        background-color: var(--journal-side);
      }
    }

    &.active {
      .button {
        border-color: var(--journal-accent);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--journal-accent) 14%, transparent);
      }
      .icon svg {
        transform: rotate(180deg);
      }
    }

    &.above .list {
      top: auto;
      bottom: calc(100% + 4px);
    }
  }

  .button {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: @selection-height;
    padding: 0 10px;
    line-height: 1.4;
    color: var(--journal-ink);
    text-align: left;
    cursor: pointer;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    transition:
      border-color 0.16s ease,
      background-color 0.16s ease,
      box-shadow 0.16s ease;

    .label {
      flex: auto;
      min-width: 0;
      .mixin-ellipsis-1();
      &.placeholder {
        color: var(--journal-muted);
      }
    }

    .icon {
      display: inline-flex;
      flex: none;
      align-items: center;
      margin-left: 8px;
      color: var(--journal-muted);

      svg {
        width: 11px;
        height: 11px;
        transform: rotate(0);
        transition: transform 0.16s ease;
      }
    }

    &:hover:not(:disabled) {
      border-color: var(--journal-line-strong);
      background-color: var(--journal-paper);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .list {
    position: absolute;
    top: calc(100% + 4px);
    left: 0;
    z-index: 40;
    min-width: 100%;
    width: max-content;
    max-width: min(320px, calc(100vw - 24px));
    max-height: 240px;
    padding: 4px;
    overflow: auto;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-md);
  }

  .list-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    width: 100%;
    min-height: 32px;
    padding: 5px 9px;
    font-size: 13px;
    line-height: 1.35;
    color: var(--journal-ink);
    text-align: left;
    cursor: pointer;
    background-color: transparent;
    border: none;
    border-radius: var(--journal-radius-sm);
    transition: background-color 0.14s ease, color 0.14s ease;

    .item-label {
      min-width: 0;
      .mixin-ellipsis-1();
    }

    .check {
      flex: none;
      font-size: 12px;
      font-weight: 700;
      color: var(--journal-accent);
    }

    &:hover,
    &:focus-visible {
      background-color: var(--journal-wash-soft);
      outline: none;
    }

    &:active {
      background-color: var(--journal-wash);
    }

    &.active {
      color: var(--journal-accent);
      font-weight: 600;
      background-color: var(--journal-wash-soft);
    }
  }

  @media (forced-colors: active) {
    .button,
    .list {
      border: 1px solid ButtonText;
    }
    .list-item.active,
    .list-item:focus-visible {
      background-color: Highlight;
      color: HighlightText;
      .check {
        color: HighlightText;
      }
    }
  }
</style>
