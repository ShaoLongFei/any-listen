<script lang="ts">
  import { windowDarg } from '@/shared/browser/widnow.svelte'
</script>

{#snippet logo()}
  <span class="brand-name">Any Listen</span>
{/snippet}

{#if import.meta.env.VITE_IS_DESKTOP}
  <div class="aside-logo drag-no-any-modal">
    {@render logo()}
  </div>
{/if}
{#if import.meta.env.VITE_IS_WEB}
  <div class="aside-logo" {@attach windowDarg}>
    {@render logo()}
  </div>
{/if}

<style lang="less">
  .aside-logo {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    align-items: center;
    padding: 16px 18px 10px;
    color: var(--journal-ink);
  }

  .brand-name {
    font-family: var(--journal-serif);
    font-size: 24px;
    font-weight: 700;
    line-height: 1.15;
    letter-spacing: -0.02em;
    white-space: nowrap;
  }
</style>
