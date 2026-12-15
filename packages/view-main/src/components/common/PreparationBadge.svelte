<script lang="ts">
  let {
    status,
    label,
    compact = false,
  }: {
    status: 'idle' | 'resolving' | 'buffering' | 'ready' | 'failed'
    label: string
    compact?: boolean
  } = $props()
</script>

<span class="badge" class:compact data-preparation-status={status}>
  <span class="dot" aria-hidden="true"></span>
  <span class="label">{label}</span>
</span>

<style lang="less">
  .badge {
    --badge-color: var(--journal-muted);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    padding: 2px 8px;
    border: 1px solid color-mix(in srgb, var(--badge-color) 30%, var(--journal-line));
    border-radius: 999px;
    background: color-mix(in srgb, var(--badge-color) 10%, var(--journal-surface));
    color: var(--badge-color);
    font-size: 11px;
    font-weight: 500;
    line-height: 1.25;
    white-space: nowrap;
  }
  .compact {
    padding: 1px 6px;
    font-size: 10.5px;
  }
  .dot {
    width: 6px;
    height: 6px;
    flex: none;
    border-radius: 50%;
    background: currentColor;
  }
  [data-preparation-status='resolving'] {
    --badge-color: var(--journal-warning);
    .dot {
      border-radius: 1px;
      transform: rotate(45deg);
    }
  }
  [data-preparation-status='buffering'] {
    --badge-color: var(--journal-warning);
    .dot {
      background: transparent;
      border: 1.5px solid currentColor;
    }
  }
  [data-preparation-status='ready'] {
    --badge-color: var(--journal-success);
  }
  [data-preparation-status='failed'] {
    --badge-color: var(--journal-danger);
    .dot {
      border-radius: 0;
    }
  }
  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  @media (forced-colors: active) {
    .badge {
      border: 1px solid CanvasText;
    }
  }
</style>
