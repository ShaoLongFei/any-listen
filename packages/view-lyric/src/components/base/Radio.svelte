<script lang="ts" generics="T">
  import type { Snippet } from 'svelte'
  let {
    value,
    checked = false,
    id,
    name,
    arialabel,
    label,
    disabled = false,
    onselect,
    children,
  }: {
    value: T
    checked?: boolean
    id: string
    name?: string
    arialabel?: string
    label?: string
    disabled?: boolean
    onselect: (value: T) => void
    children?: Snippet
  } = $props()
</script>

<div class="radio" class:disabled>
  <input
    {id}
    type="radio"
    class="sr-input"
    aria-label={arialabel ?? (children ? undefined : label)}
    {checked}
    {disabled}
    {value}
    {name}
    onchange={() => {
      if (disabled) return
      onselect(value)
    }}
    onkeydown={(event) => {
      if (disabled) return
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        event.stopPropagation()
        onselect(value)
      }
    }}
  />
  <label for={id} class="content">
    <span class="circle" aria-hidden="true">
      <span class="dot"></span>
    </span>
    {#if children}
      <span class="label">{@render children()}</span>
    {:else if label}
      <span class="label">{label}</span>
    {/if}
  </label>
</div>

<style lang="less">
  .radio {
    position: relative;
    display: inline-flex;
    align-items: center;
    font-size: 14px;

    &.disabled {
      opacity: 0.48;
      .content,
      .circle,
      .label {
        cursor: not-allowed;
      }
    }
  }

  .sr-input {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: 0;
    padding: 0;
    opacity: 0;
    pointer-events: none;

    &:focus-visible + .content .circle {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }

    &:checked + .content {
      .circle {
        border-color: var(--journal-accent);
      }
      .dot {
        opacity: 1;
        transform: scale(1);
      }
    }
  }

  .content {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;

    &:hover .circle {
      border-color: var(--journal-accent);
    }
  }

  .circle {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    background-color: var(--journal-surface);
    border: 1.5px solid var(--journal-line-strong);
    border-radius: 50%;
    transition: border-color 0.16s ease;
  }

  .dot {
    width: 8px;
    height: 8px;
    background-color: var(--journal-accent);
    border-radius: 50%;
    opacity: 0;
    transform: scale(0.4);
    transition:
      transform 0.15s ease,
      opacity 0.15s ease;
  }

  .label {
    flex: auto;
    font-size: 1em;
    line-height: 1.45;
    color: var(--journal-ink);
  }

  @media (forced-colors: active) {
    .circle {
      border: 1.5px solid ButtonText;
      background-color: Canvas;
    }
    .sr-input:checked + .content .circle {
      border-color: Highlight;
    }
    .dot {
      background-color: Highlight;
    }
  }
</style>
