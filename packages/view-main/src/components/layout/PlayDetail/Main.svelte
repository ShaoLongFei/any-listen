<script lang="ts">
  import LeftInfo from './LeftInfo/index.svelte'
  import RightLyric from './RightLyric/index.svelte'

  let {
    introend,
    comments = [],
    musicInfo = null,
  }: {
    introend: boolean
    comments?: AnyListen.Resource.MusicCommentItem[]
    musicInfo?: AnyListen.Music.MusicInfo | null
  } = $props()
</script>

<div class="player-detail-main">
  <LeftInfo {comments} {musicInfo} />
  <RightLyric {introend} />
</div>

<style lang="less">
  .player-detail-main {
    position: relative;
    z-index: 2;
    pointer-events: none;
    box-sizing: border-box;
    display: grid;
    grid-template-columns: minmax(260px, 40%) minmax(0, 1fr);
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
    gap: clamp(20px, 4vw, 56px);
    padding: clamp(16px, 3vw, 32px) clamp(18px, 5vw, 64px);
    max-width: 1280px;
    width: 100%;
    margin: 0 auto;
  }

  @media (max-width: 720px) {
    .player-detail-main {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto minmax(180px, 1fr);
      gap: 14px;
      padding: 14px 16px;
    }
  }
</style>
