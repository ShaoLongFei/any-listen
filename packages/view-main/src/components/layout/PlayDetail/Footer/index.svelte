<script lang="ts">
  import RightControlBtns from './RightControlBtns.svelte'
  import LeftControlBtns from './LeftControlBtns.svelte'
  import MiddlePlayProgress from './MiddlePlayProgress.svelte'
  import PlayBtns from './PlayBtns.svelte'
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
    </div>
  {/if}
</footer>

<style lang="less">
  .footer {
    position: relative;
    z-index: 4;
    flex: none;
    border-top: 1px solid var(--journal-line);
    background-color: var(--journal-side);
  }

  .footer-content {
    position: relative;
    box-sizing: border-box;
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
      padding: 8px 14px 10px;
      gap: 6px;
    }

    .control {
      display: flex;
      flex-flow: row wrap;
      justify-content: space-between;
      align-items: center;
      gap: 8px 4px;
    }

    .side {
      flex: 1 1 0;
    }

    .side.left {
      order: 2;
      justify-content: flex-start;
    }

    .side.right {
      order: 3;
      justify-content: flex-end;
    }

    .side > :global(.container) {
      width: 100%;
      justify-content: space-around;
      gap: 2px;
    }

    .side > :global(.container) :global(button) {
      min-width: 34px;
      min-height: 34px;
    }

    .control > :global(.play-btns) {
      order: 1;
      width: 100%;
      justify-content: center;
    }
  }
</style>
