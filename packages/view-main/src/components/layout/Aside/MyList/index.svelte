<script lang="ts">
  import type { Position } from '@/components/base/Menu.svelte'
  import { t } from '@/plugins/i18n'
  import Header from './Header.svelte'
  import List from './List.svelte'

  let {
    activeMenuListId = null,
    onopenmenu,
  }: {
    activeMenuListId?: string | null
    onopenmenu?: (item: AnyListen.List.MyListInfo | null, position: Position) => void
  } = $props()
</script>

<section class="my-playlists" aria-label={$t('my_list')}>
  <Header />
  <List {activeMenuListId} {onopenmenu} />
</section>

<style lang="less">
  .my-playlists {
    display: flex;
    flex: 1 1 auto;
    min-height: 0;
    flex-flow: column nowrap;
    padding-top: 6px;
    border-top: 1px solid color-mix(in srgb, var(--journal-line) 70%, transparent);
    overflow: hidden;
  }
</style>
