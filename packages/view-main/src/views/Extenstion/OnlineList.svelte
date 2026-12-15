<script lang="ts">
  import Empty from '@/components/material/Empty.svelte'
  import { useOnlineExtensionList } from '@/modules/extension/reactive.svelte'
  import { getOnlineExtensionList } from '@/modules/extension/store/actions'
  import ListItemOnline from './ListItemOnline.svelte'
  import { t } from '@/plugins/i18n'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { showExtensionDetailModal } from '@/components/apis/extensionDetail'

  let loading = $state(false)
  const list = useOnlineExtensionList()

  $effect(() => {
    loading = true
    void getOnlineExtensionList().finally(() => {
      loading = false
    })
  })
</script>

<div class="container">
  {#if list.val.length}
    <ul class="list" {@attach verticalScrollbar({ offset: '4px' })}>
      {#each list.val as ext (ext.id)}
        <ListItemOnline
          {ext}
          onshowdetail={async () => {
            await showExtensionDetailModal(ext)
          }}
        />
      {/each}
    </ul>
  {:else}
    <Empty label={loading ? $t('loading') : ''} />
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
