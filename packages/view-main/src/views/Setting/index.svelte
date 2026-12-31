<script lang="ts">
  import Header from './Header.svelte'
  import { location, query } from '@/plugins/routes'
  import { setLastHistory } from '@/modules/resource/actions'
  import { viewTypes } from './shared'

  const activeView = $derived<(typeof viewTypes)[number]>(viewTypes.find((t) => t == $query.type) ?? 'app')

  $effect(() => {
    setLastHistory($location, { ...$query })
  })
</script>

<div class="view-container container">
  <Header activeview={activeView} />
  {#if activeView == 'app'}
    {#await import('./AppSetting/AppSetting.svelte') then { default: AppSetting }}
      <AppSetting />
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
      .settings-item-content {
        margin-left: 0;
      }

      .settings-title {
        margin: 0;
        font-family: var(--journal-serif);
        font-size: 21px;
        font-weight: 700;
        line-height: 1.25;
        letter-spacing: -0.015em;
        color: var(--journal-ink);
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
