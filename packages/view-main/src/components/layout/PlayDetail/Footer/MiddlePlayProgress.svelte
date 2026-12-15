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
    width: 100%;
    font-size: 12px;
    color: var(--journal-muted);
  }

  .time {
    flex: none;
    min-width: 40px;
    font-variant-numeric: tabular-nums;
    &:last-child {
      text-align: right;
    }
  }

  .progress {
    position: relative;
    flex: 1 1 auto;
    padding: 6px 0;
    margin: 0 10px;
  }
</style>
