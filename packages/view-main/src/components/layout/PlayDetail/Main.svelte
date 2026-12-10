<script lang="ts">
  import LeftInfo from './LeftInfo/index.svelte'
  import RightLyric from './RightLyric/index.svelte'

  let { introend }: { introend: boolean } = $props()
</script>

<div class="player-detail-main">
  <LeftInfo />
  <RightLyric {introend} />
</div>

<style lang="less">
  .player-detail-main {
    position: relative;
    display: grid;
    grid-template-columns: minmax(280px, 42%) minmax(0, 1fr);
    flex: auto;
    min-height: 0;
    overflow: hidden;
    gap: clamp(16px, 4vw, 56px);
    padding: clamp(12px, 3vw, 36px) clamp(16px, 5vw, 72px);
  }

  @media (max-width: 720px) {
    .player-detail-main {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(120px, 1fr);
      gap: 12px;
      overflow: auto;
      padding: 12px 16px;
    }
  }
</style>
