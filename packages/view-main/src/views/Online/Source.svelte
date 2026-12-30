<script lang="ts">
  import { extT } from '@/modules/extension/i18n'
  import type { SourceType } from './shared.svelte'

  export interface LeadingChipAction {
    id: string
    label: string
    active: boolean
    onclick: () => void
  }

  let {
    list,
    active,
    ariaLabel = 'Platform',
    leadingAction,
    onchange,
  }: {
    list: SourceType[]
    active?: string
    ariaLabel?: string
    leadingAction?: LeadingChipAction
    onchange: (source: SourceType) => void
  } = $props()
</script>

<div class="source-bar" role="group" aria-label={ariaLabel}>
  {#if leadingAction}
    <button
      type="button"
      class="source-chip aggregated-chip"
      class:active={leadingAction.active}
      aria-pressed={leadingAction.active}
      onclick={() => !leadingAction.active && leadingAction.onclick()}
    >
      {leadingAction.label}
    </button>
  {/if}
  {#each list as source (source.sId)}
    {@const isActive = source.sId === active}
    <button
      type="button"
      class="source-chip"
      class:active={isActive}
      aria-pressed={isActive}
      onclick={() => source.sId !== active && onchange(source)}
    >
      {$extT(source.extensionId, source.name)}
    </button>
  {/each}
</div>

<style lang="less">
  .source-bar {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    align-items: center;
    gap: 8px;
    padding: 10px clamp(14px, 2.5vw, 28px);
    overflow-x: auto;
    border-bottom: 1px solid var(--journal-line);
    scrollbar-width: thin;
  }

  .source-chip {
    flex: none;
    min-height: 30px;
    padding: 4px 13px;
    font-size: 13px;
    font-weight: 500;
    line-height: 1.3;
    color: var(--journal-muted);
    cursor: pointer;
    background: transparent;
    border: 1px solid var(--journal-line);
    border-radius: 999px;
    white-space: nowrap;
    transition:
      background-color 0.16s ease,
      border-color 0.16s ease,
      color 0.16s ease;

    &:hover:not(.active) {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
      border-color: var(--journal-line-strong);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }

    &.active {
      font-weight: 650;
      color: var(--journal-accent);
      background: var(--journal-wash);
      border-color: color-mix(in srgb, var(--journal-accent) 45%, var(--journal-line));
    }
  }

  @media (forced-colors: active) {
    .source-chip {
      border: 1px solid ButtonText;
    }
    .source-chip.active {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }
  }
</style>
