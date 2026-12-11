<script lang="ts">
  import { lyricLine, lyricLines } from '@/modules/lyric/reactive.svelte'
  import { musicInfo, playerPlaying, statusText } from '@/modules/player/reactive.svelte'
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
  <p class="name">{musicLabel || $t('journal.idle')}</p>
  <p class="status-text">{status || (!musicLabel ? $t('journal.start') : '')}</p>
  <NextPreparation compact />
</div>

<style lang="less">
  .container {
    flex: auto;
    min-width: 0;
    contain: content;
  }
  .name {
    padding: 3px 0;
    font-size: 15px;
    font-weight:700;
    color: var(--journal-ink);
    .mixin-ellipsis-1();
  }

  .status-text {
    box-sizing: content-box;
    height: 18px;
    padding-bottom: 3px;
    font-size: 12px;
    color:var(--journal-muted);
    .mixin-ellipsis-1();
  }
</style>
