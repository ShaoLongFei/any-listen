<script lang="ts">
  import { query, replace } from '@/plugins/routes'
  import SettingList from './SettingList.svelte'
  import SettingView from './SettingView.svelte'
  import { settings } from './settings'

  const hasExplicitChapter = $derived(Boolean($query.id && settings.some((e) => e.id == $query.id)))
  const activeSetting = $derived(settings.find((e) => e.id == $query.id) ?? settings[0])
</script>

<div class="settings-app-container" class:has-detail={hasExplicitChapter}>
  {#if settings.length}
    <SettingList
      active={activeSetting.id}
      onchange={(id: string) => {
        void replace('/settings', { type: 'app', id })
      }}
    />
  {/if}
  {#if activeSetting}
    <SettingView
      settings={activeSetting}
      onback={() => {
        void replace('/settings', { type: 'app' })
      }}
    />
  {/if}
</div>

<style lang="less">
  .settings-app-container {
    display: flex;
    flex: 1 1 auto;
    flex-flow: row nowrap;
    min-height: 0;
    overflow: hidden;
  }

  @media (max-width: 700px) {
    .settings-app-container {
      :global(.settings-list-container) {
        display: none;
      }
      :global(.settings-app-list) {
        width: 100%;
        max-width: none;
        border-right: none;
      }

      &.has-detail {
        :global(.settings-app-list) {
          display: none;
        }
        :global(.settings-list-container) {
          display: flex;
        }
      }
    }
  }
</style>
