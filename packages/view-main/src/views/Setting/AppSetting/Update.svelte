<script lang="ts">
  import { showUpdateModal } from '@/components/apis/updateModal'
  import Btn from '@/components/base/Btn.svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { useDownloadProgress, useVersionInfo } from '@/modules/version/reactive.svelte'
  import { t } from '@/plugins/i18n'
  import { dateFormat, sizeFormate } from '@/shared'
  import { openDevTools } from '@/shared/ipc/app'

  let versionInfo = useVersionInfo()
  let progress = useDownloadProgress()
  const allowPreRelease = useSettingValue('common.allowPreRelease')

  let lastClickTime = 0
  let clickNum = 0
  let commitId = $derived(versionInfo.val.commit)
  let commitDate = $derived(dateFormat(versionInfo.val.commitDate))

  const handleOpenDevTools = () => {
    if (window.performance.now() - lastClickTime > 1000) {
      if (clickNum > 0) clickNum = 0
    } else if (clickNum > 4) {
      void openDevTools()
      clickNum = 0
      return
    }
    clickNum++
    lastClickTime = window.performance.now()
  }

  const downloadProgress = $derived(
    versionInfo.val.status == 'downloading'
      ? progress.val?.percent
        ? `${progress.val.percent.toFixed(2)}% - ${sizeFormate(progress.val.transferred)}/${sizeFormate(progress.val.total)} - ${sizeFormate(progress.val.bytesPerSecond)}/s`
        : $t('settings.update.init')
      : ''
  )

  const latestVersion = $derived(
    versionInfo.val.newVersion?.beta?.length && allowPreRelease.val
      ? versionInfo.val.newVersion.beta[0].version
      : versionInfo.val.newVersion?.version
  )
</script>

<div class="update-card">
  <div class="meta-rows">
    {#if import.meta.env.VITE_IS_DESKTOP}
      <div class="meta-row" role="presentation" onclick={handleOpenDevTools}>
        <span class="label">{$t('settings.update.current_label')}</span>
        <span class="val code">{versionInfo.val.version}</span>
      </div>
    {:else}
      <div class="meta-row">
        <span class="label">{$t('settings.update.current_label')}</span>
        <span class="val code">{versionInfo.val.version}</span>
      </div>
    {/if}
    {#if commitId}
      <div class="meta-row">
        <span class="label">{$t('settings.update.commit_id')}</span>
        <span class="val code select">{commitId}</span>
      </div>
    {/if}
    {#if commitDate}
      <div class="meta-row">
        <span class="label">{$t('settings.update.commit_date')}</span>
        <span class="val code select">{commitDate}</span>
      </div>
    {/if}
    <div class="meta-row">
      <span class="label">{$t('settings.update.latest_label')}</span>
      <span class="val code">
        {versionInfo.val.newVersion && latestVersion != '0.0.0' ? latestVersion : $t('settings.update.unknown')}
      </span>
    </div>
  </div>

  {#if downloadProgress}
    <div class="status-note">
      {$t('settings.update.downloading')} · {$t('settings.update.progress')}{downloadProgress}
    </div>
  {/if}

  {#if versionInfo.val.newVersion}
    <div class="status-row">
      {#if versionInfo.val.isLatest}
        <span class="status-text">{$t('settings.update.latest')}</span>
      {:else if versionInfo.val.isUnknown}
        <span class="status-text">{$t('settings.update.unknown_tip')}</span>
      {:else if versionInfo.val.status != 'downloading'}
        <span class="status-text highlight">{$t('settings.update.new_version')}</span>
      {/if}
      <Btn min onclick={showUpdateModal}>
        {$t('settings.update.open_version_modal_btn')}
      </Btn>
    </div>
  {:else if versionInfo.val.status == 'checking'}
    <div class="status-note">{$t('settings.update.checking')}</div>
  {/if}
</div>

<style lang="less">
  .update-card {
    display: flex;
    flex-flow: column nowrap;
    gap: 12px;
    max-width: 520px;
    padding: 14px 16px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .meta-rows {
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
  }

  .meta-row {
    display: flex;
    flex-flow: row wrap;
    gap: 6px;
    font-size: 13px;
    line-height: 1.5;
  }

  .label {
    color: var(--journal-muted);
  }

  .val {
    color: var(--journal-ink);
    font-variant-numeric: tabular-nums;
  }

  .status-note {
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--journal-muted);
  }

  .status-row {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--journal-line);
  }

  .status-text {
    font-size: 13px;
    color: var(--journal-muted);
    &.highlight {
      color: var(--journal-accent);
      font-weight: 600;
    }
  }
</style>
