<script lang="ts">
  import PlayerProgressBar from '@/components/common/PlayerProgressBar.svelte'
  import { duration, progress } from '@/modules/player/reactive.svelte'
</script>

<div class="middle-play-progress">
  <span class="time">{$progress.nowPlayTimeStr}</span>
  <div class="progress">
    <PlayerProgressBar />
  </div>
  <span class="time">{$duration.label}</span>
</div>

<style lang="less">
  .middle-play-progress {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    align-items: center;
    gap: 10px;
    width: 100%;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
  }

  .time {
    flex: none;
    min-width: 34px;
    white-space: nowrap;

    &:first-child {
      text-align: right;
    }

    &:last-child {
      text-align: left;
    }
  }

  .progress {
    position: relative;
    flex: auto;
    min-width: 0;
    height: 18px;
  }
</style>
