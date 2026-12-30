<script lang="ts">
  import TogglePlayModeBtn from '@/components/common/TogglePlayModeBtn.svelte'
  import VolumeBtn from '@/components/common/VolumeBtn.svelte'
  import PlaylistBtn from '@/components/common/PlaylistBtn/index.svelte'
  import PlayerMusicHeartBtn from '@/components/common/PlayerMusicHeartBtn.svelte'
  import DesktopLyricBtn from '@/components/common/DesktopLyricBtn/index.svelte'
  import SourceSwitcherBtn from '@/components/SourceSwitcher/SourceSwitcherBtn.svelte'
</script>

<div class="container">
  <SourceSwitcherBtn compact />
  <PlayerMusicHeartBtn />
  <PlaylistBtn />
  <VolumeBtn />
  <TogglePlayModeBtn />
  <DesktopLyricBtn />
</div>

<style lang="less">
  .container {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    align-items: center;
    gap: 10px;
    padding: 0 4px 0 12px;

    :global(> button:not(:disabled)) {
      color: var(--journal-muted);
    }
  }
</style>
