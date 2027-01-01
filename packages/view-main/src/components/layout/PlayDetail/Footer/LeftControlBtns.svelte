<script lang="ts">
  import SoundEffectBtn from '@/components/common/SoundEffectBtn/index.svelte'
  import PlaybackRateBtn from '@/components/common/PlaybackRateBtn.svelte'
  import CommentBtn from '@/components/common/CommentBtn.svelte'
  import LyricCardBtn from '@/components/common/LyricCard/LyricCardBtn.svelte'
  import DesktopLyricBtn from '@/components/common/DesktopLyricBtn/index.svelte'
  import DownloadTrackBtn from './DownloadTrackBtn.svelte'
</script>

<div class="container" data-tip-scope="bar">
  <SoundEffectBtn />
  <PlaybackRateBtn />
  <DownloadTrackBtn />
  <CommentBtn />
  <LyricCardBtn />
  {#if import.meta.env.VITE_IS_DESKTOP}
    <DesktopLyricBtn />
  {/if}
</div>

<style lang="less">
  .container {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    align-items: center;
    gap: 10px;
  }
</style>
