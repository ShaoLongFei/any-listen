<script lang="ts">
  import PlayInfo from './components/PlayInfo.svelte'
  import Pic from './components/Pic.svelte'
  import ControlBtns from './components/ControlBtns.svelte'
  import MiniPlayProgress from './components/MiniPlayProgress.svelte'
  import PlayerProgressBar from '@/components/common/PlayerProgressBar.svelte'
  import MiddlePlayProgress from './components/MiddlePlayProgress.svelte'
  import PlayBtns from './components/PlayBtns.svelte'
  import Container from './components/Container.svelte'

  let { compact = false }: { compact?: boolean } = $props()
</script>

<Container>
  <div class="journal-bar" class:compact>
    <div class="track">
      <Pic />
      <PlayInfo />
    </div>
    <div class="transport">
      <PlayBtns />
    </div>
    <div class="seek">
      {#if compact}
        <MiddlePlayProgress />
      {:else}
        <MiniPlayProgress />
        <div class="direct-seek"><PlayerProgressBar /></div>
      {/if}
    </div>
    <div class="tools">
      <ControlBtns />
    </div>
  </div>
</Container>

<style lang="less">
  .journal-bar {
    display: grid;
    grid-template-columns: minmax(180px, 1fr) minmax(240px, 1.15fr) minmax(170px, 1fr);
    grid-template-rows: 1fr auto;
    align-items: center;
    column-gap: 16px;
    width: 100%;
    height: 100%;
    padding: 6px clamp(12px, 2.2vw, 28px);
  }

  .track {
    grid-row: 1 / 3;
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  .transport {
    display: flex;
    justify-content: center;
    align-items: center;
  }

  .seek {
    grid-column: 2;
    grid-row: 2;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .direct-seek {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 18px;
  }

  .seek :global(.middle-play-progress) {
    width: 100%;
    font-variant-numeric: tabular-nums;
  }

  .tools {
    grid-column: 3;
    grid-row: 1 / 3;
    justify-self: end;
  }

  .compact {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-rows: minmax(46px, 1fr) 26px 44px;
    gap: 0 8px;
    padding: 4px 12px 2px;
  }

  .compact .track {
    grid-row: 1;
    gap: 10px;
  }

  .compact .transport {
    grid-column: 2;
    grid-row: 1;
  }

  .compact .seek {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .compact .tools {
    grid-row: 3;
    grid-column: 1 / -1;
    justify-self: stretch;
    border-top: 1px solid var(--journal-line);
    padding-top: 2px;
  }

  .compact .tools :global(.container) {
    justify-content: space-around;
    width: 100%;
    padding: 0;
    gap: 4px;
  }

  .compact .tools :global(button) {
    min-width: 40px;
    min-height: 38px;
  }
</style>
