<script lang="ts">
  import Header from './Header.svelte'
  import { query } from '@/plugins/routes'
  import { viewTypes } from './shared'

  const activeView = $derived<(typeof viewTypes)[number]>(viewTypes.find((t) => t == $query.type) ?? 'app')
</script>

<div class="view-container container">
  <Header activeview={activeView} />
  {#if activeView == 'app'}
    {#await import('./AppSetting/AppSetting.svelte') then { default: AppSetting }}
      <AppSetting />
    {/await}
  {:else if activeView == 'extension'}
    {#await import('./ExtensionSetting/ExtensionSetting.svelte') then { default: ExtensionSetting }}
      <ExtensionSetting />
    {/await}
  {:else if activeView == 'logs'}
    {#await import('./Logs/Logs.svelte') then { default: Logs }}
      <Logs />
    {/await}
  {/if}
</div>

<style lang="less">
  .container {
    display: flex;
    flex-flow: column nowrap;
    min-height: 0;
    font-size: 14px;
    background-color: var(--journal-paper);
    color: var(--journal-ink);

    :global {
      .settings-item {
        padding: 14px 0;
        border-bottom: 1px solid var(--journal-line);

        &:last-child {
          border-bottom: none;
        }
      }
      .settings-item-content {
        margin-left: 0;
      }
      .settings-title {
        margin: 0 0 8px;
        padding: 0 0 12px;
        font-family: var(--journal-serif);
        font-size: 20px;
        font-weight: 700;
        letter-spacing: -0.01em;
        color: var(--journal-ink);
        border-bottom: 1px solid var(--journal-line);
      }

      .p {
        padding: 4px 0;
        line-height: 1.5;
        color: var(--journal-ink);
        .btn + .btn {
          margin-left: 8px;
        }
      }

      .gap-top {
        margin-top: 10px;
        &:first-child {
          margin-top: 0;
        }
      }

      .small {
        font-size: 12.5px;
        line-height: 1.5;
        color: var(--journal-muted);
      }
    }
  }
</style>
