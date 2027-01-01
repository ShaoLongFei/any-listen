<script lang="ts">
  import TogglePlayModeBtn from '@/components/common/TogglePlayModeBtn.svelte'
  import VolumeBtn from '@/components/common/VolumeBtn.svelte'
  import PlaylistBtn from '@/components/common/PlaylistBtn/index.svelte'
  import PlayerMusicHeartBtn from '@/components/common/PlayerMusicHeartBtn.svelte'
  import LyricOptionsBtn from './LyricOptionsBtn.svelte'
</script>

<div class="container" data-tip-scope="bar">
  <LyricOptionsBtn />
  <PlayerMusicHeartBtn />
  <PlaylistBtn />
  <VolumeBtn />
  <TogglePlayModeBtn />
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
