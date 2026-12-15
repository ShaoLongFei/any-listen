<script lang="ts">
  import type { Snippet } from 'svelte'

  let {
    name,
    desc,
    children,
  }: {
    name?: string
    desc?: string
    children?: Snippet
  } = $props()
</script>

<div class="settings-item-title-container">
  {#if name || desc}
    <div class="settings-item-title-content">
      {#if name}
        <h4 class="settings-item-title">{name}</h4>
      {/if}
      {#if desc}
        <p class="settings-item-desc">{desc}</p>
      {/if}
    </div>
  {/if}
  {#if children}
    <div class="settings-item-control">
      {@render children()}
    </div>
  {/if}
</div>

<style lang="less">
  .settings-item-title-container {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
  }

  .settings-item-title-content {
    display: flex;
    flex-flow: column nowrap;
    gap: 3px;
  }

  .settings-item-title {
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.4;
    color: var(--journal-ink);
  }

  .settings-item-desc {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--journal-muted);
    max-width: 64ch;
  }

  .settings-item-control {
    min-width: 0;
  }
</style>
