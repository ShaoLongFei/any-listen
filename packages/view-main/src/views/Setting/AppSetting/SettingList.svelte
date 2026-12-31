<script lang="ts">
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { SETTING_NAV_GROUPS, settings } from './settings'
  import type { SettingListSection } from './settings'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { t } from '@/plugins/i18n'

  let {
    active,
    onchange,
  }: {
    active?: SettingListSection['id']
    onchange: (id: string) => void
  } = $props()

  const groupedSections = $derived(
    SETTING_NAV_GROUPS.map((group) => ({
      ...group,
      items: settings.filter((section) => section.group === group.id),
    })).filter((group) => group.items.length > 0)
  )
</script>

<nav class="settings-app-list" aria-label={$t('settings__type_app')}>
  <div class="list" {@attach verticalScrollbar({ offset: '2px', scrollbarWidth: '5px' })}>
    {#each groupedSections as group (group.id)}
      <div class="nav-group">
        <div class="group-heading">{$t(group.name)}</div>
        {#each group.items as item (item.id)}
          {@const isActive = item.id == active}
          <button
            type="button"
            class="list-item"
            class:active={isActive}
            aria-current={isActive ? 'page' : undefined}
            onclick={() => {
              onchange(item.id)
            }}
          >
            <span class="item-icon" aria-hidden="true">
              <SvgIcon name={item.icon} />
            </span>
            <span class="item-label">{$t(item.name)}</span>
            <span class="item-chevron" aria-hidden="true">
              <SvgIcon name="angle-right-solid" />
            </span>
          </button>
        {/each}
      </div>
    {/each}
  </div>
</nav>

<style lang="less">
  .settings-app-list {
    flex: none;
    width: 224px;
    min-height: 0;
    overflow: hidden;
    background-color: var(--journal-paper);
    border-right: 1px solid var(--journal-line);

    .list {
      display: flex;
      flex-flow: column nowrap;
      gap: 14px;
      height: 100%;
      padding: 14px 12px 36px;
    }

    .nav-group {
      display: flex;
      flex-flow: column nowrap;
      gap: 2px;
    }

    .group-heading {
      padding: 0 10px 5px;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.06em;
      color: var(--journal-subtle);
    }

    .list-item {
      position: relative;
      display: flex;
      flex: none;
      align-items: center;
      justify-content: space-between;
      gap: 9px;
      width: 100%;
      min-height: 36px;
      padding: 6px 10px;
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
        background-color 0.16s ease,
        border-color 0.16s ease;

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

        .item-icon {
          color: var(--journal-accent);
          opacity: 1;
        }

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

    .item-icon {
      display: inline-flex;
      flex: none;
      align-items: center;
      justify-content: center;
      width: 16px;
      height: 16px;
      color: var(--journal-muted);
      opacity: 0.85;
      transition:
        color 0.16s ease,
        opacity 0.16s ease;

      :global(svg) {
        width: 15px;
        height: 15px;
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
    .settings-app-list {
      .list {
        gap: 16px;
        padding: 12px 16px 36px;
      }

      .group-heading {
        padding: 0 4px 4px;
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
