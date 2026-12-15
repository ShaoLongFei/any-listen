<script lang="ts">
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import SettingItem from './SettingItem.svelte'
  import type { SettingListSection, SettingListItem } from './settings'
  import { t } from '@/plugins/i18n'
  import SvgIcon from '@/components/base/SvgIcon.svelte'

  let {
    settings,
    onback,
  }: {
    settings: SettingListSection
    onback?: () => void
  } = $props()

  let filterList = $derived(settings.list.filter((item) => item) as SettingListItem[])
</script>

<div class="settings-list-container">
  <div class="settings-list-scroll" {@attach verticalScrollbar({ offset: '4px' })}>
    <div class="settings-list-inner">
      {#if onback}
        <button type="button" class="chapter-back-btn" onclick={onback}>
          <SvgIcon name="back" />
          <span>{$t('settings.back_to_chapters')}</span>
        </button>
      {/if}
      <h2 class="settings-title">{$t(settings.name)}</h2>
      <div class="settings-rows">
        {#each filterList as item (item.id || item.name)}
          <SettingItem {item} />
        {/each}
      </div>
    </div>
  </div>
</div>

<style lang="less">
  .settings-list-container {
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .settings-list-scroll {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
  }

  .settings-list-inner {
    max-width: 780px;
    padding: 18px clamp(16px, 2.8vw, 32px) 60px;
  }

  .settings-rows {
    display: flex;
    flex-flow: column nowrap;
  }

  .chapter-back-btn {
    display: none;
    align-items: center;
    gap: 6px;
    margin-bottom: 12px;
    padding: 5px 10px 5px 6px;
    font-size: 13px;
    font-weight: 500;
    color: var(--journal-accent);
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: 999px;
    cursor: pointer;

    :global(svg) {
      width: 14px;
      height: 14px;
    }

    &:hover {
      background-color: var(--journal-wash-soft);
      border-color: var(--journal-line-strong);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  @media (max-width: 700px) {
    .chapter-back-btn {
      display: inline-flex;
    }
    .settings-list-inner {
      padding-bottom: 72px;
    }
  }
</style>
