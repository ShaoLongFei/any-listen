<script lang="ts">
  import { t } from '@/plugins/i18n'
  import TitleContent from '../components/TitleContent.svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { updateSetting } from '@/modules/setting/store/action'
  import Checkbox from '@/components/base/Checkbox.svelte'
  import Switch from '@/components/base/Switch.svelte'
  import { runSyncWebDAV } from '@/shared/ipc/sync'
  import Input from '@/components/base/Input.svelte'
  import { settingState } from '@/modules/setting/store/state'
  import { useSyncWebDAVState } from '@/modules/sync/reactive.svelte'
  import { dateFormat } from '@/shared'
  import { showDataMergeModeModal } from '@/components/apis/dataMergeModeModal'
  import Btn from '@/components/base/Btn.svelte'

  const webdavEnable = useSettingValue('sync.webdav.enable')
  const webdavDebugEnable = useSettingValue('sync.webdav.debugEnable')
  const webdavUrl = useSettingValue('sync.webdav.url')
  const webdavUsername = useSettingValue('sync.webdav.username')
  const webdavPath = useSettingValue('sync.webdav.path')
  const webdavState = useSyncWebDAVState()

  let disabled = $derived(!webdavUrl.val || !webdavUsername.val || !webdavPath.val)
  let disabledSyncBtn = $derived(disabled || (webdavState.val.status !== 'idle' && webdavState.val.status !== 'error'))

  let webdavStateText = $derived.by(() => {
    switch (webdavState.val.status) {
      case 'idle':
        if (!webdavEnable.val) return ''
        return $t('settings.dataSync.webdav_state_idle', {
          time: webdavState.val.nextSyncTime ? dateFormat(webdavState.val.nextSyncTime) : '-',
        })
      case 'syncing':
        return $t('settings.dataSync.webdav_state_syncing')
      case 'error':
        return $t('settings.dataSync.webdav_state_error', { msg: webdavState.val.error || 'Unknown error' })
      case 'waiting':
        return $t('settings.dataSync.webdav_state_waiting')
    }
    return ''
  })

  let url = $state(settingState.setting['sync.webdav.url'])
  let path = $state(settingState.setting['sync.webdav.path'])
  let username = $state(settingState.setting['sync.webdav.username'])
  let password = $state(settingState.setting['sync.webdav.password'])
  let enableList = $state(settingState.setting['sync.webdav.syncEnable.list'])
  let enableDislike = $state(settingState.setting['sync.webdav.syncEnable.dislike'])

  const runSync = async () => {
    await runSyncWebDAV(
      async () => {
        return showDataMergeModeModal('list')
      },
      async () => {
        return showDataMergeModeModal('dislike')
      }
    ).catch((err) => {
      console.error(err)
    })
  }
  const handleEnableWebdav = async (enabled: boolean) => {
    if (enabled) await runSync()
    await updateSetting({ 'sync.webdav.enable': enabled })
  }
</script>

<TitleContent name={$t('settings.dataSync.webdav')}>
  <div class="webdav-form">
    <div class="toggle-group">
      <Switch
        label={$t('settings.dataSync.webdav_enable')}
        id="settings.dataSync.webdav_enable"
        checked={webdavEnable.val}
        onchange={handleEnableWebdav}
        {disabled}
      />
      <Switch
        label={$t('settings.dataSync.webdav_debug_enable')}
        id="settings.dataSync.webdav_debug_enable"
        checked={webdavDebugEnable.val}
        onchange={async (enabled) => updateSetting({ 'sync.webdav.debugEnable': enabled })}
      />
    </div>

    <div class="field-stack">
      <Input
        id="settings.dataSync.webdav.url"
        placeholder={$t('settings.dataSync.webdav_url_placeholder')}
        value={url}
        type="url"
        disabled={webdavEnable.val}
        onchange={(val) => {
          url = val
        }}
        onblur={() => {
          void updateSetting({ 'sync.webdav.url': url })
        }}
      />
      <Input
        id="settings.dataSync.webdav.path"
        placeholder={$t('settings.dataSync.webdav_path_placeholder')}
        value={path}
        disabled={webdavEnable.val}
        onchange={(val) => {
          path = val
        }}
        onblur={() => {
          void updateSetting({ 'sync.webdav.path': path })
        }}
      />
      <div class="credentials-row">
        <Input
          id="settings.dataSync.webdav.username"
          placeholder={$t('settings.dataSync.webdav_username_placeholder')}
          value={username}
          disabled={webdavEnable.val}
          onchange={(val) => {
            username = val
          }}
          onblur={() => {
            void updateSetting({ 'sync.webdav.username': username })
          }}
        />
        <Input
          id="settings.dataSync.webdav.password"
          placeholder={$t('settings.dataSync.webdav_password_placeholder')}
          value={password}
          type="password"
          disabled={webdavEnable.val}
          onchange={(val) => {
            password = val
          }}
          onblur={() => {
            void updateSetting({ 'sync.webdav.password': password })
          }}
        />
      </div>
    </div>

    <div class="checkbox-group">
      <Checkbox
        label={$t('settings.dataSync.webdav_syncEnable_list')}
        id="settings.dataSync.webdav_syncEnable_list"
        checked={enableList}
        onchange={(val) => {
          enableList = val
          void updateSetting({ 'sync.webdav.syncEnable.list': val })
        }}
      />
      <Checkbox
        label={$t('settings.dataSync.webdav_syncEnable_dislike')}
        id="settings.dataSync.webdav_syncEnable_dislike"
        checked={enableDislike}
        onchange={(val) => {
          enableDislike = val
          void updateSetting({ 'sync.webdav.syncEnable.dislike': val })
        }}
      />
    </div>

    <div class="sync-footer">
      <Btn variant="primary" min disabled={disabledSyncBtn} onclick={runSync}>
        {$t('settings.dataSync.webdav_sync')}
      </Btn>
      {#if webdavStateText}
        <p class="sync-status" class:error={webdavState.val.status === 'error'}>{webdavStateText}</p>
      {/if}
    </div>
  </div>
</TitleContent>

<style lang="less">
  .webdav-form {
    display: flex;
    flex-flow: column nowrap;
    gap: 14px;
    max-width: 540px;
  }

  .toggle-group {
    display: flex;
    flex-flow: row wrap;
    gap: 10px 24px;
    align-items: center;
  }

  .field-stack {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
  }

  .credentials-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .checkbox-group {
    display: flex;
    flex-flow: row wrap;
    gap: 10px 24px;
    align-items: center;
  }

  .sync-footer {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    gap: 12px;
  }

  .sync-status {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--journal-muted);

    &.error {
      color: var(--journal-danger);
    }
  }

  @media (max-width: 520px) {
    .credentials-row {
      grid-template-columns: 1fr;
    }
  }
</style>
