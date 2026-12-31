<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
  import { formatDownloadQualityBadge, openSingleDownloadModal } from '@/modules/download/actions'
  import { buildTrackKey, downloadStore } from '@/modules/download/store.svelte'

  const currentTrack = $derived($playMusicInfo?.musicInfo ?? null)
  const trackKey = $derived(currentTrack ? buildTrackKey(currentTrack) : '')
  const downloadedQuality = $derived(trackKey ? downloadStore.getTrackDownloadedQuality(trackKey) : null)
  const isDownloaded = $derived(Boolean(downloadedQuality))
  const label = $derived(
    downloadedQuality
      ? $t('download.downloaded_badge', { quality: formatDownloadQualityBadge(downloadedQuality) })
      : $t('user_list_music_menu__download')
  )
</script>

<button
  type="button"
  class="footer-icon-btn"
  class:downloaded={isDownloaded}
  disabled={!currentTrack}
  aria-label={label}
  title={label}
  onclick={() => {
    if (!currentTrack) return
    openSingleDownloadModal([currentTrack])
  }}
>
  <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
    <use xlink:href="#icon-download" />
  </svg>
</button>

<style lang="less">
  .footer-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    color: var(--journal-muted);
    background: transparent;
    border: 0;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      color 0.16s ease,
      background-color 0.16s ease;

    &:disabled {
      cursor: not-allowed;
      opacity: 0.4;
    }

    &.downloaded {
      color: var(--journal-accent);
    }

    &:not(:disabled):hover {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
    }

    &.downloaded:not(:disabled):hover {
      color: var(--journal-accent-hover);
      background: var(--journal-wash);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }
</style>
