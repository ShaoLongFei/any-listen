<script lang="ts">
  import { i18n, t } from '@/plugins/i18n'
  import TitleContent from '../components/TitleContent.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { onMount } from 'svelte'
  import { showNotify } from '@/components/apis/notify'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'
  import { getMusicUrlCount, clearMusicUrl, clearMusicLyric, getMusicLyricCount } from '@/shared/ipc/music'

  let musicUrlCacheSize = $state(0)
  let musicLyricCacheSize = $state(0)

  const refreshCounts = () => {
    void getMusicUrlCount().then((count) => {
      musicUrlCacheSize = count
    })
    void getMusicLyricCount().then((count) => {
      musicLyricCacheSize = count
    })
  }

  const handleClearUrl = async () => {
    const confirmed = await showSimpleConfirmModal(
      i18n.t('settings.clear_confirm', { name: i18n.t('settings.other.clear_music_url_cache') }),
      { cancelBtn: i18n.t('cancel_button_text'), confirmBtn: i18n.t('confirm_button_text') }
    )
    if (!confirmed) return
    await clearMusicUrl().catch((err: Error) => {
      console.error('Clear cache error:', err)
      showNotify($t('settings.other.clear_cache_failed', { msg: err.message }))
      throw err
    })
    musicUrlCacheSize = 0
    showNotify($t('settings.other.clear_cache_success'))
  }

  const handleClearLyric = async () => {
    const confirmed = await showSimpleConfirmModal(
      i18n.t('settings.clear_confirm', { name: i18n.t('settings.other.clear_music_lyric_cache') }),
      { cancelBtn: i18n.t('cancel_button_text'), confirmBtn: i18n.t('confirm_button_text') }
    )
    if (!confirmed) return
    await clearMusicLyric().catch((err: Error) => {
      console.error('Clear cache error:', err)
      showNotify($t('settings.other.clear_cache_failed', { msg: err.message }))
      throw err
    })
    musicLyricCacheSize = 0
    showNotify($t('settings.other.clear_cache_success'))
  }

  onMount(() => {
    refreshCounts()
    const onCacheUpdated = (event: Event) => {
      const kind = (event as CustomEvent<string>).detail
      if (!kind || kind === 'musicUrl' || kind === 'lyric') refreshCounts()
    }
    window.addEventListener('anylisten:cache-updated', onCacheUpdated)
    return () => {
      window.removeEventListener('anylisten:cache-updated', onCacheUpdated)
    }
  })
</script>

<TitleContent name={$t('settings.other.music_cache')}>
  <div class="cache-card">
    <div class="cache-metrics">
      <div class="metric">
        <span class="label">{$t('settings.other.music_url_cache')}</span>
        <strong class="value">{musicUrlCacheSize}</strong>
      </div>
      <div class="metric">
        <span class="label">{$t('settings.other.music_lyric_cache')}</span>
        <strong class="value">{musicLyricCacheSize}</strong>
      </div>
    </div>
    <p class="global-note">{$t('settings.other.music_cache_global_note')}</p>
    <div class="cache-actions">
      <Btn min disabled={!musicUrlCacheSize} onclick={handleClearUrl}>
        {$t('settings.other.clear_music_url_cache')}
      </Btn>
      <Btn min disabled={!musicLyricCacheSize} onclick={handleClearLyric}>
        {$t('settings.other.clear_music_lyric_cache')}
      </Btn>
    </div>
  </div>
</TitleContent>

<style lang="less">
  .cache-card {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
    max-width: 680px;
    padding: 12px 14px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .cache-metrics {
    display: flex;
    flex-flow: row wrap;
    gap: 8px 24px;
  }

  .metric {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 13px;
  }

  .label,
  .global-note {
    color: var(--journal-muted);
  }

  .global-note {
    margin: 0;
    font-size: 12px;
  }

  .value {
    font-weight: 600;
    color: var(--journal-ink);
    font-variant-numeric: tabular-nums;
  }

  .cache-actions {
    display: flex;
    flex-flow: row wrap;
    gap: 10px;
  }
</style>
