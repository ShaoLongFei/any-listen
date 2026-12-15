<script lang="ts">
  let {
    label,
    type = 'primary',
    opacity = 1,
  }: { label: string; type?: 'primary' | 'secondary' | 'tertiary'; opacity?: number } = $props()
</script>

<span class={['badge', type]} style:opacity>{label}</span>

<style lang="less">
  .badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    font-size: 11px;
    font-weight: 500;
    line-height: 1.35;
    vertical-align: middle;
    text-align: center;
    white-space: nowrap;
    border: 1px solid transparent;
    border-radius: var(--journal-radius-xs);
    font-variant-numeric: tabular-nums;

    &.primary {
      color: var(--journal-accent);
      background-color: var(--journal-wash-soft);
      border-color: color-mix(in srgb, var(--journal-accent) 28%, var(--journal-line));
    }
    &.secondary {
      color: var(--journal-muted);
      background-color: var(--journal-side);
      border-color: var(--journal-line);
    }
    &.tertiary {
      color: var(--journal-success);
      background-color: color-mix(in srgb, var(--journal-success) 10%, var(--journal-surface));
      border-color: color-mix(in srgb, var(--journal-success) 32%, var(--journal-line));
    }
  }

  @media (forced-colors: active) {
    .badge {
      border: 1px solid CanvasText;
    }
  }
</style>
