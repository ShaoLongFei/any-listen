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
    <div class="track"><Pic /><PlayInfo /></div>
    <div class="transport"><PlayBtns /></div>
    <div class="seek">
      {#if compact}<MiddlePlayProgress />{:else}
        <MiniPlayProgress />
        <div class="direct-seek"><PlayerProgressBar /></div>
      {/if}
    </div>
    <div class="tools"><ControlBtns /></div>
  </div>
</Container>

<style lang="less">
  .journal-bar { display:grid; grid-template-columns:minmax(0,1fr) minmax(180px,.9fr) minmax(0,1fr); grid-template-rows:1fr auto; align-items:center; column-gap:16px; width:100%; height:100%; padding:5px clamp(10px,2vw,32px); }
  .track { grid-row:1/3; display:flex; align-items:center; min-width:0; height:64px; }
  .transport { display:flex; justify-content:center; height:100%; }
  .seek { grid-column:2; grid-row:2; display:flex; align-items:center; gap:8px; }
  .direct-seek { position:relative; flex:1; min-width:0; padding:8px 0; }
  .seek :global(.content) { padding:4px 0; }
  .seek :global(.middle-play-progress) { width:100%; font-variant-numeric:tabular-nums; }
  .tools { grid-column:3; grid-row:1/3; justify-self:end; }
  .compact { grid-template-columns:minmax(0,1fr) auto; grid-template-rows:minmax(48px,1fr) 26px 42px; gap:0; }
  .compact .track { grid-row:1; height:100%; }
  .compact .seek { grid-column:1/-1; }
  .compact .tools { grid-row:3; grid-column:1/-1; justify-self:stretch; border-top:1px solid var(--journal-line); }
  .compact .tools :global(.container:first-child) { justify-content:space-around; padding:0; }
  .compact .tools :global(button) { min-width:40px; min-height:40px; display:inline-grid; place-items:center; }
</style>
