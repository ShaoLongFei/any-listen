<script lang="ts">
  import { t } from '@/plugins/i18n'
  import type { Snippet } from 'svelte'
  let {
    label,
    desc,
    children,
  }: {
    label?: string
    desc?: string
    children?: Snippet
  } = $props()
</script>

<div class="no-item">
  <p class="title">{label || $t('no_item')}</p>
  {#if desc}
    <p class="desc">{desc}</p>
  {/if}
  {#if children}
    <div class="actions">
      {@render children()}
    </div>
  {/if}
</div>

<style lang="less">
  .no-item {
    position: relative;
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 100%;
    padding: 32px 20px;
    text-align: center;

    .title {
      font-size: var(--font-size, 1rem);
      font-weight: 500;
      color: var(--journal-muted);
    }

    .desc {
      max-width: 360px;
      font-size: 13px;
      line-height: 1.5;
      color: var(--journal-muted);
      opacity: 0.85;
    }

    .actions {
      margin-top: 6px;
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      justify-content: center;
    }
  }
</style>
