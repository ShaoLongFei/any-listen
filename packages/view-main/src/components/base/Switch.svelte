<script lang="ts">
  import type { Snippet } from 'svelte'

  let {
    checked = false,
    id,
    arialabel,
    label,
    disabled = false,
    onchange,
    children,
  }: {
    checked: boolean
    id?: string
    arialabel?: string
    label?: string
    disabled?: boolean
    onchange: (checked: boolean) => void
    children?: Snippet
  } = $props()

  const toggle = () => {
    if (disabled) return
    onchange(!checked)
  }
</script>

<div class="switch-field" class:disabled>
  <button
    type="button"
    {id}
    role="switch"
    class="switch-track"
    class:checked
    aria-checked={checked}
    aria-label={arialabel ?? (children ? undefined : label)}
    {disabled}
    onclick={toggle}
  >
    <span class="switch-thumb" aria-hidden="true"></span>
  </button>
  {#if children}
    <label for={id} class="switch-label">{@render children()}</label>
  {:else if label}
    <label for={id} class="switch-label">{label}</label>
  {/if}
</div>

<style lang="less">
  .switch-field {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    vertical-align: middle;

    &.disabled {
      opacity: 0.48;
      .switch-track,
      .switch-label {
        cursor: not-allowed;
      }
    }
  }

  .switch-track {
    position: relative;
    display: inline-flex;
    flex: none;
    align-items: center;
    width: 40px;
    height: 22px;
    padding: 2px;
    cursor: pointer;
    background-color: var(--journal-side);
    border: 1px solid var(--journal-line-strong);
    border-radius: 999px;
    transition:
      background-color 0.18s ease,
      border-color 0.18s ease;

    &:hover:not(:disabled) {
      border-color: var(--journal-muted);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }

    &.checked {
      background-color: var(--journal-accent);
      border-color: var(--journal-accent);

      &:hover:not(:disabled) {
        background-color: var(--journal-accent-hover);
        border-color: var(--journal-accent-hover);
      }

      .switch-thumb {
        transform: translateX(18px);
        background-color: var(--journal-accent-ink);
      }
    }
  }

  .switch-thumb {
    width: 16px;
    height: 16px;
    background-color: var(--journal-surface);
    border: 1px solid color-mix(in srgb, var(--journal-ink) 12%, transparent);
    border-radius: 50%;
    box-shadow: 0 1px 2px rgba(50, 45, 41, 0.16);
    transform: translateX(0);
    transition:
      transform 0.18s ease,
      background-color 0.18s ease;
  }

  .switch-label {
    font-size: 14px;
    line-height: 1.45;
    color: var(--journal-ink);
    cursor: pointer;
  }

  @media (pointer: coarse) {
    .switch-track {
      width: 44px;
      height: 24px;
      &.checked .switch-thumb {
        transform: translateX(20px);
      }
    }
    .switch-thumb {
      width: 18px;
      height: 18px;
    }
  }

  @media (forced-colors: active) {
    .switch-track {
      border: 1px solid ButtonText;
      background-color: Canvas;
    }
    .switch-track.checked {
      background-color: Highlight;
      border-color: Highlight;
    }
    .switch-thumb {
      background-color: ButtonText;
      border-color: ButtonText;
    }
    .switch-track.checked .switch-thumb {
      background-color: HighlightText;
      border-color: HighlightText;
    }
  }
</style>
