<script lang="ts">
  import RightControlBtns from './RightControlBtns.svelte'
  import LeftControlBtns from './LeftControlBtns.svelte'
  import MiddlePlayProgress from './MiddlePlayProgress.svelte'
  import PlayBtns from './PlayBtns.svelte'
  import PlayStatusText from './PlayStatusText.svelte'
  import { fade } from 'svelte/transition'

  let { introend }: { introend: boolean } = $props()
</script>

<footer class="footer">
  {#if introend}
    <div in:fade={{ delay: 5 }} class="footer-content">
      <MiddlePlayProgress />
      <div class="control">
        <div class="side left">
          <LeftControlBtns />
        </div>
        <PlayBtns />
        <div class="side right">
          <RightControlBtns />
        </div>
      </div>
      <PlayStatusText />
    </div>
  {/if}
</footer>

<style lang="less">
  .footer {
    flex: none;
    border-top: 1px solid var(--journal-line);
    background-color: var(--journal-side);
  }

  .footer-content {
    position: relative;
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
    max-width: 1280px;
    width: 100%;
    margin: 0 auto;
    padding: 10px clamp(14px, 3vw, 32px) 16px;
  }

  .control {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: 12px;
  }

  .side {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    min-width: 0;

    &.left {
      justify-content: flex-start;
    }

    &.right {
      justify-content: flex-end;
    }
  }

  @media (max-width: 650px) {
    .footer-content {
      padding: 8px 14px 12px;
      gap: 8px;
    }

    .control {
      display: flex;
      flex-flow: row wrap;
      justify-content: space-between;
      gap: 8px;
    }

    .side.left {
      order: 2;
      flex: 0 1 auto;
    }

    .side.right {
      order: 3;
      flex: 0 1 auto;
    }

    .control > :global(.play-btns) {
      order: 1;
      width: 100%;
      justify-content: center;
    }
  }
</style>
