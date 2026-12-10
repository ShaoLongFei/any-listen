<script lang="ts">
  let { status, label, compact = false }: {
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
    --badge-color: var(--color-font-label);
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    padding: 3px var(--ui-space-2, 8px);
    border: 1px solid color-mix(in srgb, var(--badge-color) 26%, transparent);
    border-radius: 999px;
    background: color-mix(in srgb, var(--badge-color) 9%, transparent);
    color: var(--badge-color);
    font-size: 11px;
    line-height: 1.2;
    white-space: nowrap;
  }
  .compact { padding: 2px 6px; font-size: 10px; }
  .dot {
    width: 6px;
    height: 6px;
    flex: none;
    border-radius: 50%;
    background: currentColor;
  }
  [data-preparation-status='resolving'], [data-preparation-status='buffering'] {
    --badge-color: var(--color-secondary, currentColor);
    .dot { border-radius: 1px; }
  }
  [data-preparation-status='ready'] { --badge-color: var(--color-primary); }
  [data-preparation-status='failed'] { --badge-color: var(--color-error, currentColor); }
  [data-preparation-status='resolving'] .dot { transform: rotate(45deg); }
</style>
