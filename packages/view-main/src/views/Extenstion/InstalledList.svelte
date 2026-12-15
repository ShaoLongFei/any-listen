<script lang="ts">
  import Empty from '@/components/material/Empty.svelte'
  import { extensionList } from '@/modules/extension/reactive.svelte'
  import ListItem from './ListItem.svelte'
  import type { viewTypes } from './shared'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { showExtensionDetailModal } from '@/components/apis/extensionDetail'

  let { type }: { type: Omit<(typeof viewTypes)[number], 'online'> } = $props()
  let list = $derived(
    type == 'installed'
      ? $extensionList
      : type == 'enabled'
        ? $extensionList.filter((e) => e.enabled)
        : $extensionList.filter((e) => !e.enabled)
  )
</script>

<div class="container">
  {#if list.length}
    <ul class="list" {@attach verticalScrollbar({ offset: '4px' })}>
      {#each list as ext (ext.id)}
        <ListItem
          {ext}
          onshowdetail={async () => {
            await showExtensionDetailModal(ext)
          }}
        />
      {/each}
    </ul>
  {:else}
    <Empty />
  {/if}
</div>

<style lang="less">
  .container {
    position: relative;
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    min-height: 0;
    overflow: hidden;
  }

  .list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
    gap: 14px;
    align-content: start;
    min-height: 0;
    margin: 0;
    padding: 16px clamp(16px, 2.5vw, 28px) 32px;
    list-style: none;
    overflow: hidden;
  }
</style>
