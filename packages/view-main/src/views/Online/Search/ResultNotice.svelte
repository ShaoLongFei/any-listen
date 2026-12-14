<script lang="ts">
  import { t } from '@/plugins/i18n'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import type { resultState } from '../catalog'

  let { state, onretry }: { state: Exclude<ReturnType<typeof resultState>, 'ready'>; onretry?: () => void } = $props()
</script>

<div class="notice">
  <SvgIcon name="search" />
  <div role="status">
    <p>{$t(`online.search.${state}`)}</p>
    {#if state === 'empty'}<small>{$t('online.search.empty_hint')}</small>{/if}
  </div>
  {#if state === 'error' && onretry}<button type="button" onclick={onretry}>{$t('list_reload')}</button>{/if}
</div>

<style lang="less">
  .notice { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px 12px; align-content: start; align-items: baseline; padding: clamp(24px, 5vh, 52px) 0; }
  .notice :global(svg) { align-self: start; width: 20px; height: 20px; color: var(--journal-accent); }
  p { font: 600 clamp(16px, 2vw, 22px)/1.3 var(--journal-serif); }
  small { display: block; margin-top: 6px; color: var(--journal-muted); line-height: 1.5; }
  button { grid-column: 2; justify-self: start; min-height: 32px; color: var(--journal-accent); text-decoration: underline; cursor: pointer; background: none; border: 0; }
  button:focus-visible { outline: 2px solid currentColor; }
</style>
