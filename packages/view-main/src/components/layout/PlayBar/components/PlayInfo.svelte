<script lang="ts">
  import { lyricLine, lyricLines } from '@/modules/lyric/reactive.svelte'
  import { musicInfo, playerPlaying, statusText } from '@/modules/player/reactive.svelte'
  import { setShowPlayDetail } from '@/modules/playDetail/store/commit'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { buildMusicName } from '@any-listen/common/tools'
  import { t } from '@/plugins/i18n'
  import NextPreparation from '@/components/common/NextPreparation.svelte'

  let nameFormat = useSettingValue('download.fileName')
  let status = $derived($playerPlaying && $lyricLines.length ? $lyricLine.text : $statusText)
  let musicLabel = $derived.by(() => {
    const info = $musicInfo
    if (!info.id) return ''
    return buildMusicName(nameFormat.val, info.name, info.singer)
  })
</script>

<div class="container">
  <button
    type="button"
    class="track-trigger"
    aria-label={$t('settings.play_detail')}
    onclick={() => {
      setShowPlayDetail(true)
    }}
  >
    <span class="name">{musicLabel || $t('journal.idle')}</span>
    <span class="status-text">{status || (!musicLabel ? $t('journal.start') : '')}</span>
  </button>
  <NextPreparation compact />
</div>

<style lang="less">
  .container {
    flex: auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
    contain: content;
  }

  .track-trigger {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    width: 100%;
    min-width: 0;
    padding: 0;
    text-align: left;
    background: transparent;
    border: none;
    border-radius: var(--journal-radius-xs);
    cursor: pointer;

    &:hover .name {
      color: var(--journal-accent);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .name {
    width: 100%;
    font-size: 14px;
    font-weight: 650;
    line-height: 1.35;
    color: var(--journal-ink);
    transition: color 0.16s ease;
    .mixin-ellipsis-1();
  }

  .status-text {
    width: 100%;
    min-height: 17px;
    font-size: 12px;
    line-height: 1.4;
    color: var(--journal-muted);
    .mixin-ellipsis-1();
  }
</style>
