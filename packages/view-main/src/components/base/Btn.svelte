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
    class: className,
    children,
    rawtype = 'button',
    'aria-label': arialabel,
    'aria-pressed': ariapressed,
    title,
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
    'aria-pressed'?: boolean
    title?: string
    class?: string[]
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
  class={[
    'btn',
    `btn--${variant}`,
    { min, middle, outline, link, icon, icontext, active, loading: isBusy },
    ...(className ?? []),
  ]}
  aria-label={arialabel}
  aria-pressed={ariapressed}
  aria-busy={isBusy || undefined}
  {title}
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
    min-height: 34px;
    padding: 7px 14px;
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

      &:not(:disabled) {
        &:hover {
          background-color: var(--journal-accent-hover);
          border-color: var(--journal-accent-hover);
        }
        &:active {
          background-color: var(--journal-accent-active);
          border-color: var(--journal-accent-active);
        }
      }
    }

    &.btn--danger {
      color: var(--journal-danger);
      background-color: var(--journal-surface);
      border-color: color-mix(in srgb, var(--journal-danger) 42%, var(--journal-line));

      &:not(:disabled) {
        &:hover {
          background-color: color-mix(in srgb, var(--journal-danger) 9%, var(--journal-surface));
          border-color: var(--journal-danger);
        }
        &:active {
          background-color: color-mix(in srgb, var(--journal-danger) 16%, var(--journal-surface));
        }
      }
    }

    &.btn--ghost {
      background-color: transparent;
      border-color: transparent;

      &:not(:disabled) {
        &:hover {
          background-color: var(--journal-wash-soft);
          border-color: transparent;
        }
        &:active {
          background-color: var(--journal-wash);
          border-color: transparent;
        }
      }
    }

    &.outline {
      background-color: transparent;
      border-color: var(--journal-line);

      &:not(:disabled):hover {
        background-color: var(--journal-wash-soft);
        border-color: var(--journal-line-strong);
      }
    }

    &.active:not(.btn--primary):not(.link) {
      color: var(--journal-accent);
      background-color: var(--journal-wash);
      border-color: color-mix(in srgb, var(--journal-accent) 45%, var(--journal-line));
      font-weight: 600;
    }

    &.link {
      min-height: auto;
      padding: 0;
      color: var(--btn-font, var(--journal-accent));
      background-color: transparent;
      border: 1px solid transparent;
      border-radius: var(--journal-radius-xs);
      transition-property: color, opacity, background-color;

      &:not(:disabled):hover {
        color: var(--journal-accent-hover);
        text-decoration: underline;
        text-underline-offset: 3px;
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

      &.link {
        color: var(--btn-font, var(--journal-muted));
        text-decoration: none;

        &:not(:disabled):hover {
          color: var(--journal-ink);
          background-color: var(--journal-wash-soft);
          text-decoration: none;
        }
        &:not(:disabled):active {
          color: var(--journal-accent);
          background-color: var(--journal-wash);
        }
      }

      :global(svg) {
        width: 100%;
        height: 100%;
      }
      &.min {
        width: var(--size, 1.75rem);
        height: var(--size, 1.75rem);
        padding: 4px;
      }
    }

    &.icontext {
      gap: 5px;
    }

    &.loading {
      cursor: progress;
    }
  }

  .middle {
    min-height: 30px;
    padding: 5px 12px;
    font-size: 13px;
  }

  .min {
    min-height: 26px;
    padding: 3px 9px;
    font-size: 12px;
  }

  @media (pointer: coarse) {
    .btn:not(.link):not(.min) {
      min-height: 38px;
    }
    .btn.icon:not(.min) {
      min-width: 36px;
      min-height: 36px;
    }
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
    .btn.link {
      border-color: transparent;
      color: LinkText;
    }
  }
</style>
