<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { showListEditModal } from '@/components/apis/listEditModal'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
</script>

<div class="container">
  <h2>{$t('journal.nav.my_playlists')}</h2>
  <button
    type="button"
    class="create-btn"
    aria-label={$t('user_list_menu__create')}
    title={$t('user_list_menu__create')}
    onclick={() => {
      void showListEditModal()
    }}
  >
    <SvgIcon name="plus" />
  </button>
</div>

<style lang="less">
  .container {
    flex: none;
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: space-between;
    padding: 4px 12px 4px 22px;
  }

  h2 {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.08em;
    color: var(--journal-muted);
  }

  .create-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    padding: 0;
    color: var(--journal-muted);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      color 0.16s ease,
      background-color 0.16s ease,
      border-color 0.16s ease;

    :global(svg) {
      width: 14px;
      height: 14px;
    }

    &:hover {
      color: var(--journal-accent);
      background: var(--journal-wash-soft);
      border-color: var(--journal-line);
    }

    &:active {
      background: var(--journal-wash);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }
</style>
