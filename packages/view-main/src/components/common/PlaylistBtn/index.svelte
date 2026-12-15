<script lang="ts">
  import NextPreparation from '@/components/common/NextPreparation.svelte'
  import PopupBtn from '@/components/material/PopupBtn.svelte'
  import { t } from '@/plugins/i18n'
  // import Header from './Header.svelte'
  // import type { TabType } from './shared'
  import QueueList from './QueueList.svelte'
  import { tick } from 'svelte'

  let render = $state(false)
  // let activeTab = $state<TabType>('queue')
</script>

<PopupBtn
  height="32rem"
  aria-label={$t('player__list')}
  onvisible={(visible) => {
    void tick().then(() => {
      render = visible
    })
  }}
>
  <div class="icon">
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 192 192">
      <use xlink:href="#icon-playlist" />
    </svg>
  </div>
  {#snippet content()}
    <div class="container">
      <!-- <Header bind:active={activeTab} /> -->
      {#if render}
        <!-- {#if activeTab == 'queue'} -->
        <h3>{$t('playlist__queue')}</h3>
        <NextPreparation />
        <QueueList />
        <!-- {:else} -->
        <!-- {/if} -->
      {/if}
    </div>
  {/snippet}
</PopupBtn>

<style lang="less">
  // .container {
  //   flex: none;
  //   height: 100%;
  // }

  .icon {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 5px;
    color: var(--journal-muted);
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      color 0.16s ease,
      background-color 0.16s ease;

    &:hover {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
    }
  }

  .container {
    display: flex;
    flex-flow: column nowrap;
    gap: var(--ui-space-3);
    width: min(500px, calc(100vw - 32px));
    min-height: 300px;
    max-height: min(70vh, 620px);
    padding: var(--ui-space-2);
    overflow: hidden;
    border: 1px solid var(--color-border);
    border-radius: var(--ui-radius-md);
    background: var(--ui-surface-elevated);
    box-shadow: var(--ui-shadow-elevated);
  }
</style>
