<script lang="ts">
  import MusicHeartBtn from './MusicHeartBtn.svelte'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
</script>

<div class="icon">
  <MusicHeartBtn musicinfo={$playMusicInfo?.musicInfo} link />
</div>

<style lang="less">
  // .container {
  //   flex: none;
  //   height: 100%;
  // }

  .icon :global {
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 30px;
      height: 30px;
      padding: 5px;
      border-radius: var(--journal-radius-sm);
    }
  }
</style>
