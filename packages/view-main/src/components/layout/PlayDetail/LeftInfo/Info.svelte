<script lang="ts">
  import SourceSwitcherBtn from '@/components/SourceSwitcher/SourceSwitcherBtn.svelte'
  import { musicInfo } from '@/modules/player/reactive.svelte'
  import { t } from '@/plugins/i18n'
</script>

<div class="info">
  <h2 class="track-title" title={$musicInfo.name || $t('journal.idle')}>
    {$musicInfo.name || $t('journal.idle')}
  </h2>
  {#if $musicInfo.singer}
    <p class="track-artist" title={$musicInfo.singer}>{$musicInfo.singer}</p>
  {:else if !$musicInfo.name}
    <p class="track-artist">{$t('journal.start')}</p>
  {/if}
  {#if $musicInfo.album}
    <p class="track-album" title={$musicInfo.album}>
      <span class="meta-label">{$t('play_detail.music_album')}</span>{$musicInfo.album}
    </p>
  {/if}
  {#if $musicInfo.id}
    <div class="source-row">
      <SourceSwitcherBtn />
    </div>
  {/if}
</div>

<style lang="less">
  .info {
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    gap: 5px;
    width: 100%;
    min-width: 0;
  }

  .track-title {
    margin: 0;
    font-family: var(--journal-serif);
    font-size: clamp(18px, 2.2vw, 24px);
    font-weight: 700;
    line-height: 1.25;
    letter-spacing: -0.015em;
    color: var(--journal-ink);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: break-word;
  }

  .track-artist {
    margin: 0;
    font-size: 14px;
    font-weight: 500;
    line-height: 1.4;
    color: var(--journal-muted);
    .mixin-ellipsis-1();
  }

  .track-album {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.4;
    color: var(--journal-subtle);
    .mixin-ellipsis-1();
  }

  .meta-label {
    color: var(--journal-subtle);
  }

  .source-row {
    margin-top: 6px;
    display: flex;
    align-items: center;
  }
</style>
