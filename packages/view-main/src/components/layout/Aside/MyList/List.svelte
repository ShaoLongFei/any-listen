<script lang="ts">
  import ListItem from './ListItem.svelte'
  import type { Position } from '@/components/base/Menu.svelte'
  import { getAllList } from '@/modules/musicLibrary/store/actions'
  import { scrollPointerEvents } from '@/shared/compositions/scrollPointerEvents.svelte'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { useUserList } from '@/modules/musicLibrary/reactive.svelte'
  import { sortable } from '@/shared/compositions/sortable.svelte'
  import { showListEditModal } from '@/components/apis/listEditModal'
  import { t } from '@/plugins/i18n'
  import { updateUserListPosition } from './action'

  let {
    activeMenuListId = null,
    onopenmenu,
  }: {
    activeMenuListId?: string | null
    onopenmenu?: (item: AnyListen.List.MyListInfo | null, position: Position) => void
  } = $props()

  const userLists = useUserList(null)
  const lists = $derived(userLists.val)
</script>

<div class="list-wrap">
  {#await getAllList()}
    <div class="list-container tip">{$t('list_loading')}</div>
  {:then _}
    <div
      class="list-container my-list-container"
      role="list"
      tabindex="-1"
      {@attach scrollPointerEvents}
      {@attach verticalScrollbar({ offset: '2px', scrollbarWidth: '5px' })}
      oncontextmenu={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onopenmenu?.(null, { x: event.pageX, y: event.pageY })
      }}
    >
      {#if lists.length}
        <ul
          class="list"
          {@attach sortable({
            onupdate: (parentId, id, toTargetId, position) => {
              void updateUserListPosition(id, position)
            },
            filter: 'default-list',
            activeElement: 'my-list-container',
          })}
        >
          {#each lists as item, index (item.id)}
            <li class="list-item draggable-item" data-id={item.id}>
              <ListItem
                listInfo={item}
                active={activeMenuListId === item.id}
                {index}
                onopenmenu={(position) => {
                  onopenmenu?.(item, position)
                }}
              />
            </li>
          {/each}
        </ul>
      {:else}
        <div class="empty-playlists">
          <button
            type="button"
            class="empty-create"
            onclick={() => {
              void showListEditModal()
            }}
          >
            + {$t('user_list_menu__create')}
          </button>
        </div>
      {/if}
    </div>
  {:catch error}
    <div class="list-container tip">{error.message}</div>
  {/await}
</div>

<style lang="less">
  .list-wrap {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
  }
  .list-container {
    position: relative;
    display: block;
    height: 100%;
    padding: 2px 0 8px;
    contain: strict;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .list-item {
    padding: 0 12px;
    -webkit-user-drag: revert-layer;
  }
  .empty-playlists {
    padding: 8px 16px;
  }
  .empty-create {
    width: 100%;
    padding: 7px 10px;
    font-size: 12.5px;
    color: var(--journal-muted);
    text-align: left;
    background: transparent;
    border: 1px dashed var(--journal-line);
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      color 0.16s ease,
      border-color 0.16s ease,
      background-color 0.16s ease;

    &:hover {
      color: var(--journal-accent);
      border-color: var(--journal-line-strong);
      background: var(--journal-wash-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }
  .tip {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12.5px;
    color: var(--journal-muted);
  }
</style>
