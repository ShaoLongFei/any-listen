<script lang="ts">
  import { playerPlaying, statusText } from '@/modules/player/reactive.svelte'
  let status = $derived($playerPlaying ? '' : $statusText)
</script>

{#if status}
  <div class="play-status" role="status">
    {status}
  </div>
{/if}

<style lang="less">
  .play-status {
    font-size: 12px;
    line-height: 1.4;
    color: var(--journal-muted);
    text-align: center;
    .mixin-ellipsis-1();
  }
</style>
