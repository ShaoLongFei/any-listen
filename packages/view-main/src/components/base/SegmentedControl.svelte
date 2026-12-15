<script lang="ts" generics="T extends string | number">
  let {
    value,
    options,
    disabled = false,
    arialabel,
    onchange,
  }: {
    value: T
    options: ReadonlyArray<{ value: T; label: string; disabled?: boolean }>
    disabled?: boolean
    arialabel?: string
    onchange: (value: T) => void
  } = $props()

  let buttonEls = $state<Array<HTMLButtonElement | null>>([])

  const moveFocus = (currentIdx: number, delta: number) => {
    const enabledIndices = options
      .map((opt, idx) => (!disabled && !opt.disabled ? idx : -1))
      .filter((idx) => idx !== -1)
    if (!enabledIndices.length) return
    const pos = enabledIndices.indexOf(currentIdx)
    const nextPos = pos === -1 ? 0 : (pos + delta + enabledIndices.length) % enabledIndices.length
    const nextIdx = enabledIndices[nextPos]
    onchange(options[nextIdx].value)
    buttonEls[nextIdx]?.focus()
  }

  const handleKeydown = (event: KeyboardEvent, idx: number) => {
    if (disabled) return
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault()
        moveFocus(idx, 1)
        break
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault()
        moveFocus(idx, -1)
        break
      case 'Home': {
        event.preventDefault()
        const firstIdx = options.findIndex((o) => !o.disabled)
        if (firstIdx !== -1) {
          onchange(options[firstIdx].value)
          buttonEls[firstIdx]?.focus()
        }
        break
      }
      case 'End': {
        event.preventDefault()
        for (let i = options.length - 1; i >= 0; i--) {
          if (!options[i].disabled) {
            onchange(options[i].value)
            buttonEls[i]?.focus()
            break
          }
        }
        break
      }
    }
  }
</script>

<div class="segmented" class:disabled role="radiogroup" aria-label={arialabel}>
  {#each options as opt, idx (opt.value)}
    {@const isActive = opt.value === value}
    {@const isDisabled = disabled || Boolean(opt.disabled)}
    <button
      bind:this={buttonEls[idx]}
      type="button"
      role="radio"
      class="seg-item"
      class:active={isActive}
      aria-checked={isActive}
      tabindex={isActive || (!options.some((o) => o.value === value) && idx === 0) ? 0 : -1}
      disabled={isDisabled}
      onclick={() => {
        if (!isDisabled && !isActive) onchange(opt.value)
      }}
      onkeydown={(event) => handleKeydown(event, idx)}
    >
      {opt.label}
    </button>
  {/each}
</div>

<style lang="less">
  .segmented {
    display: inline-flex;
    flex-flow: row wrap;
    gap: 2px;
    padding: 3px;
    background-color: var(--journal-side);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);

    &.disabled {
      opacity: 0.48;
    }
  }

  .seg-item {
    min-height: 28px;
    padding: 4px 12px;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.3;
    color: var(--journal-muted);
    cursor: pointer;
    background-color: transparent;
    border: 1px solid transparent;
    border-radius: var(--journal-radius-sm);
    transition:
      background-color 0.16s ease,
      color 0.16s ease,
      border-color 0.16s ease;

    &:hover:not(:disabled):not(.active) {
      color: var(--journal-ink);
      background-color: var(--journal-wash-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
      z-index: 1;
    }

    &.active {
      color: var(--journal-accent);
      font-weight: 600;
      background-color: var(--journal-surface);
      border-color: var(--journal-line);
      box-shadow: var(--journal-shadow-sm);
    }

    &:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }
  }

  @media (pointer: coarse) {
    .seg-item {
      min-height: 34px;
      padding: 6px 14px;
    }
  }

  @media (forced-colors: active) {
    .segmented {
      border: 1px solid ButtonText;
    }
    .seg-item.active {
      background-color: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }
  }
</style>
