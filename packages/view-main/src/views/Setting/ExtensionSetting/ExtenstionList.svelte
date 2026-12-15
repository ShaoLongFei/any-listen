<script lang="ts">
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import type { ExtenstionListItem } from './shared'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { t } from '@/plugins/i18n'

  let {
    list,
    active,
    onchange,
  }: {
    list: ExtenstionListItem[]
    active?: ExtenstionListItem['id']
    onchange: (extensionSetting: ExtenstionListItem) => void
  } = $props()
</script>

<nav class="settings-extension-list" aria-label={$t('settings__type_extension')}>
  <div class="list" {@attach verticalScrollbar({ offset: '2px', scrollbarWidth: '5px' })}>
    {#each list as item (item.id)}
      {@const isActive = item.id == active}
      <button
        type="button"
        class="list-item"
        class:active={isActive}
        aria-current={isActive ? 'page' : undefined}
        onclick={() => {
          onchange(item)
        }}
      >
        <span class="item-label">{item.name}</span>
        <span class="item-chevron" aria-hidden="true">
          <SvgIcon name="angle-right-solid" />
        </span>
      </button>
    {/each}
  </div>
</nav>

<style lang="less">
  .settings-extension-list {
    flex: none;
    width: 220px;
    min-height: 0;
    overflow: hidden;
    background-color: var(--journal-paper);
    border-right: 1px solid var(--journal-line);

    .list {
      display: flex;
      flex-flow: column nowrap;
      gap: 2px;
      height: 100%;
      padding: 12px 10px 36px;
    }

    .list-item {
      position: relative;
      display: flex;
      flex: none;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      min-height: 36px;
      padding: 6px 12px;
      font-size: 13.5px;
      font-weight: 500;
      line-height: 1.35;
      color: var(--journal-ink);
      text-align: left;
      cursor: pointer;
      background-color: transparent;
      border: 1px solid transparent;
      border-radius: var(--journal-radius-sm);
      transition:
        color 0.16s ease,
        background-color 0.16s ease;

      &:hover:not(.active) {
        background-color: var(--journal-wash-soft);
      }

      &:focus-visible {
        outline: 2px solid var(--journal-focus);
        outline-offset: -2px;
      }

      &.active {
        color: var(--journal-accent);
        font-weight: 600;
        background-color: var(--journal-accent-soft);

        &::before {
          content: '';
          position: absolute;
          left: 0;
          top: 7px;
          bottom: 7px;
          width: 3px;
          border-radius: 2px;
          background-color: var(--journal-accent);
        }
      }
    }

    .item-label {
      flex: 1 1 auto;
      min-width: 0;
      .mixin-ellipsis-1();
    }

    .item-chevron {
      display: none;
      flex: none;
      color: var(--journal-muted);
      :global(svg) {
        width: 12px;
        height: 12px;
      }
    }
  }

  @media (max-width: 700px) {
    .settings-extension-list {
      .list {
        gap: 0;
        padding: 8px 16px 36px;
      }

      .list-item {
        min-height: 46px;
        padding: 10px 6px;
        font-size: 15px;
        border-radius: 0;
        border-bottom: 1px solid var(--journal-line);

        &.active {
          background-color: transparent;
          &::before {
            display: none;
          }
        }
      }

      .item-chevron {
        display: inline-flex;
        align-items: center;
      }
    }
  }
</style>
