<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { MouseEventHandler } from 'svelte/elements'

  let {
    min = false,
    middle = false,
    outline = false,
    link = false,
    variant = 'secondary',
    active = false,
    disabled = false,
    loading = false,
    onclick,
    oncontextmenu,
    onmouseenter,
    onmouseleave,
    icon = false,
    icontext = false,
    children,
    rawtype = 'button',
    'aria-label': arialabel,
  }: {
    min?: boolean
    middle?: boolean
    outline?: boolean
    link?: boolean
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
    active?: boolean
    disabled?: boolean
    loading?: boolean
    'aria-label'?: string
    icon?: boolean
    icontext?: boolean
    rawtype?: 'button' | 'submit' | 'reset'
    onclick?: (event: Parameters<MouseEventHandler<HTMLButtonElement>>[0]) => Promise<unknown> | unknown
    oncontextmenu?: MouseEventHandler<HTMLButtonElement>
    onmouseenter?: MouseEventHandler<HTMLButtonElement>
    onmouseleave?: MouseEventHandler<HTMLButtonElement>
    children: Snippet
  } = $props()

  let asyncLoading = $state(false)
  let isBusy = $derived(loading || asyncLoading)
</script>

<button
  type={rawtype}
  class={['btn', `btn--${variant}`, { min, middle, outline, link, icon, icontext, active, loading: isBusy }]}
  aria-label={arialabel}
  aria-busy={isBusy || undefined}
  disabled={disabled || isBusy}
  onclick={(event) => {
    if (!onclick) return
    let p = onclick(event)
    if (p instanceof Promise) {
      asyncLoading = true
      void p.finally(() => {
        asyncLoading = false
      })
    }
  }}
  {oncontextmenu}
  {onmouseenter}
  {onmouseleave}
>
  {@render children()}
</button>

<style lang="less">
  .btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 32px;
    padding: 6px 14px;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.25;
    color: var(--btn-font, var(--journal-ink));
    cursor: pointer;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    transition:
      background-color 0.16s ease,
      border-color 0.16s ease,
      color 0.16s ease,
      opacity 0.16s ease;

    &:disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
      z-index: 1;
    }

    &:not(.link):not(:disabled) {
      &:hover {
        background-color: var(--journal-side);
        border-color: var(--journal-line-strong);
      }
      &:active {
        background-color: var(--journal-wash);
        border-color: var(--journal-line-strong);
      }
    }

    &.btn--primary {
      color: var(--journal-accent-ink);
      background-color: var(--journal-accent);
      border-color: var(--journal-accent);
    }

    &.outline,
    &.btn--ghost {
      background-color: transparent;
    }

    &.btn--ghost {
      border-color: transparent;
    }

    &.link {
      min-height: auto;
      padding: 0;
      color: var(--btn-font, var(--journal-accent));
      background-color: transparent;
      border: 1px solid transparent;

      &:not(:disabled):hover {
        color: var(--journal-accent-hover);
      }
      &:not(:disabled):active {
        color: var(--journal-accent-active);
      }
    }

    &.icon {
      flex: none;
      width: var(--size, 2rem);
      height: var(--size, 2rem);
      min-height: 0;
      padding: 5px;

      :global(svg) {
        width: 100%;
        height: 100%;
      }
      &.min {
        width: var(--size, 1.6rem);
        height: var(--size, 1.6rem);
        padding: 4px;
      }
    }
    &.icontext {
      gap: 4px;
    }
  }
  .middle {
    min-height: 28px;
    padding: 5px 12px;
    font-size: 13px;
  }
  .min {
    min-height: 24px;
    padding: 3px 8px;
    font-size: 12px;
  }

  @media (forced-colors: active) {
    .btn {
      border: 1px solid ButtonText;
    }
    .btn.btn--primary,
    .btn.active {
      background-color: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }
  }
</style>
