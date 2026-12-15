<script lang="ts">
  import { i18n, t } from '@/plugins/i18n'
  import TitleContent from '../components/TitleContent.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { onMount } from 'svelte'
  import { clearCache, getCacheSize } from '@/shared/ipc/app'
  import { sizeFormate } from '@/shared'
  import { showNotify } from '@/components/apis/notify'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'

  let resourceCacheSize = $state('0 B')

  const handleClear = async () => {
    const confirmed = await showSimpleConfirmModal(
      i18n.t('settings.clear_confirm', { name: i18n.t('settings.other.resource_cache') }),
      { cancelBtn: i18n.t('cancel_button_text'), confirmBtn: i18n.t('confirm_button_text') }
    )
    if (!confirmed) return
    await clearCache().catch((err: Error) => {
      console.error('Clear cache error:', err)
      showNotify($t('settings.other.clear_cache_failed', { msg: err.message }))
      throw err
    })
    resourceCacheSize = '0 B'
    showNotify($t('settings.other.clear_cache_success'))
  }

  onMount(() => {
    let mounted = true
    void getCacheSize().then((size) => {
      if (!mounted) return
      resourceCacheSize = sizeFormate(size)
    })

    return () => {
      mounted = false
    }
  })
</script>

<TitleContent name={$t('settings.other.resource_cache')}>
  <div class="cache-card">
    <div class="metric">
      <span class="label">{$t('settings.other.resource_cache_label')}</span>
      <strong class="value">{resourceCacheSize}</strong>
    </div>
    <div>
      <Btn min disabled={resourceCacheSize === '0 B'} onclick={handleClear}>
        {$t('settings.other.clear_cache')}
      </Btn>
    </div>
  </div>
</TitleContent>

<style lang="less">
  .cache-card {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    max-width: 520px;
    padding: 12px 14px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .metric {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 13px;
  }

  .label {
    color: var(--journal-muted);
  }

  .value {
    font-weight: 600;
    color: var(--journal-ink);
    font-variant-numeric: tabular-nums;
  }
</style>
