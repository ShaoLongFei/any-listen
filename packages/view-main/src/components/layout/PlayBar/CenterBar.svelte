<script lang="ts">
  import PlayInfo from './components/PlayInfo.svelte'
  import Pic from './components/Pic.svelte'
  import ControlBtns from './components/ControlBtns.svelte'
  import MiddlePlayProgress from './components/MiddlePlayProgress.svelte'
  import PlayBtns from './components/PlayBtns.svelte'
  import Container from './components/Container.svelte'
</script>

<Container>
  <div class="journal-bar">
    <div class="track">
      <Pic />
      <PlayInfo />
    </div>
    <div class="transport">
      <PlayBtns />
    </div>
    <div class="seek">
      <MiddlePlayProgress />
    </div>
    <div class="tools">
      <ControlBtns />
    </div>
  </div>
</Container>

<style lang="less">
  .journal-bar {
    display: grid;
    grid-template-columns: minmax(180px, 1fr) minmax(260px, 1.35fr) minmax(180px, 1fr);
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
    min-width: 0;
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
</style>
