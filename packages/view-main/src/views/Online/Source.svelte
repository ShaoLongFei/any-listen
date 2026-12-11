<script lang="ts">
  import { extT } from '@/modules/extension/i18n'
  import type { SourceType } from './shared.svelte'

  let { list, active, onchange }: {
    list: SourceType[]
    active?: string
    onchange: (source: SourceType) => void
  } = $props()
</script>

<div class="source-list">
  {#each list as source (source.sId)}
    <button type="button" aria-pressed={source.sId === active} onclick={() => source.sId !== active && onchange(source)}>
      {$extT(source.extensionId, source.name)}
    </button>
  {/each}
</div>

<style lang="less">
  .source-list { display: flex; flex: none; gap: 6px; margin: 0 16px 12px; padding: 2px; overflow-x: auto; }
  button { flex: none; padding: 0 12px; line-height: 28px; color: var(--color-font); cursor: pointer; background: transparent; border: 1px solid var(--color-border); border-radius: 20px; }
  button:hover { background: var(--color-primary-background-hover); }
  button[aria-pressed='true'] { font-weight: 650; background: var(--color-primary-light-300-alpha-700); border-color: var(--color-primary); }
</style>
