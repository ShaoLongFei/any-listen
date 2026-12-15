<script lang="ts">
  import type { Snippet } from 'svelte'

  let {
    checked,
    id,
    name,
    arialabel,
    label,
    disabled = false,
    onchange,
    children,
  }: {
    checked: boolean
    id: string
    name?: string
    arialabel?: string
    label?: string
    disabled?: boolean
    onchange: (checked: boolean) => void
    children?: Snippet
  } = $props()
</script>

<div class="checkbox" class:disabled>
  <input
    {id}
    type="checkbox"
    class="sr-input"
    aria-label={arialabel ?? (children ? undefined : label)}
    {checked}
    {disabled}
    {name}
    onchange={(event) => {
      if (disabled) return
      onchange((event.currentTarget as HTMLInputElement).checked)
    }}
    onkeydown={(event) => {
      if (disabled) return
      if (event.key === 'Enter') {
        event.preventDefault()
        event.stopPropagation()
        onchange(!checked)
      }
    }}
  />
  <label for={id} class="content">
    <span class="box" aria-hidden="true">
      <svg class="icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 14 14" fill="none">
        <path
          d="M2.75 7.25L5.6 10.1L11.25 3.9"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </span>
    {#if children}
      <span class="label">{@render children()}</span>
    {:else if label}
      <span class="label">{label}</span>
    {/if}
  </label>
</div>

<style lang="less">
  .checkbox {
    position: relative;
    display: inline-flex;
    align-items: center;
    font-size: 14px;

    &.disabled {
      opacity: 0.48;
      .content,
      .box,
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

    &:focus-visible + .content .box {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }

    &:checked + .content {
      .box {
        background-color: var(--journal-accent);
        border-color: var(--journal-accent);
        color: var(--journal-accent-ink);
      }
      .icon {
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

    &:hover .box {
      border-color: var(--journal-accent);
    }
  }

  .box {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    color: var(--journal-accent-ink);
    background-color: var(--journal-surface);
    border: 1.5px solid var(--journal-line-strong);
    border-radius: 3px;
    transition:
      background-color 0.16s ease,
      border-color 0.16s ease;
  }

  .icon {
    width: 12px;
    height: 12px;
    opacity: 0;
    transform: scale(0.75);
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
    .box {
      border: 1.5px solid ButtonText;
      background-color: Canvas;
    }
    .sr-input:checked + .content .box {
      background-color: Highlight;
      border-color: Highlight;
      color: HighlightText;
    }
  }
</style>
