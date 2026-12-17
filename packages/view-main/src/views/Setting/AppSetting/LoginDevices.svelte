<script lang="ts">
  import TitleContent from '../components/TitleContent.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'
  import { getLoginDevices, removeLoginDevice } from '@/modules/app/store/action'
  import { i18n, t } from '@/plugins/i18n'
  import { dateFormat } from '@/shared'
  import { onMount } from 'svelte'

  const DEVICE_ALIAS_KEY = 'ANY_LISTEN_DEVICE_LABEL'
  let list = $state.raw<Array<AnyListen.LoginDevice & { isCurrent: boolean }>>([])
  let currentAccountId = $state('')
  let deviceAlias = $state('')

  const saveAlias = () => {
    try {
      const trimmed = deviceAlias.trim()
      if (trimmed) localStorage.setItem(DEVICE_ALIAS_KEY, trimmed)
      else localStorage.removeItem(DEVICE_ALIAS_KEY)
    } catch {}
  }

  const iniList = () => {
    void getLoginDevices().then(({ list: l, currentId }) => {
      const current = l.find((item) => item.clientId == currentId)
      currentAccountId = current?.accountId ?? ''
      list = l
        .map((item) => {
          return {
            ...item,
            isCurrent: item.clientId == currentId,
          }
        })
        .toReversed()
    })
  }

  const removeSession = async (id: string) => {
    const confirmed = await showSimpleConfirmModal(i18n.t('settings.remove_device_confirm'), {
      cancelBtn: i18n.t('cancel_button_text'),
      confirmBtn: i18n.t('confirm_button_text'),
    })
    if (!confirmed) return
    await removeLoginDevice(id)
    const newList = [...list]
    const idx = newList.findIndex((l) => l.clientId == id)
    if (idx >= 0) newList.splice(idx, 1)
    list = newList
    iniList()
  }

  onMount(() => {
    try {
      deviceAlias = localStorage.getItem(DEVICE_ALIAS_KEY) ?? ''
    } catch {}
    iniList()
  })
</script>

<TitleContent name={$t('settings__security_login_devices')}>
  <div class="settings-login-devices">
    {#if currentAccountId}
      <div class="device-identity">
        <div class="identity-row">
          <span class="identity-label">{$t('login_devices_account_id')}</span>
          <span class="code">{currentAccountId}</span>
        </div>
        <div class="identity-row">
          <label class="identity-label" for="device-alias-input">{$t('login_devices_alias_label')}</label>
          <input
            id="device-alias-input"
            type="text"
            class="alias-input"
            maxlength="40"
            bind:value={deviceAlias}
            placeholder={$t('login_devices_alias_placeholder')}
            onblur={saveAlias}
            onkeydown={(e) => { if (e.key === 'Enter') saveAlias() }}
          />
        </div>
      </div>
    {/if}
    {#each list as item (item.clientId)}
      <div class="list-item" class:current={item.isCurrent}>
        <div class="content">
          <div class="sub-row">
            <div class="id code">{item.clientId}</div>
            <div class="ip code">{item.ip}</div>
          </div>
          <div class="meta-times">
            <div class="time">
              <span>{$t('login_devices_last_active')}</span>
              <time class="code" title={new Date(item.lastActive).toLocaleString()}>
                {dateFormat(item.lastActive, 'Y-M-D h:m:s')}
              </time>
            </div>
            <div class="time">
              <span>{$t('login_devices_create_time')}</span>
              <time class="code" title={new Date(item.timestamp).toLocaleString()}>
                {dateFormat(item.timestamp, 'Y-M-D h:m:s')}
              </time>
            </div>
          </div>
          <div class="ua code">{item.userAgent}</div>
        </div>
        <div class="btns">
          {#if item.isCurrent}
            <span class="current-session">{$t('login_devices_current_device')}</span>
          {:else}
            <Btn
              min
              variant="danger"
              onclick={async () => {
                await removeSession(item.clientId)
              }}>{$t('btn_remove')}</Btn
            >
          {/if}
        </div>
      </div>
    {/each}
  </div>
</TitleContent>

<style lang="less">
  .settings-login-devices {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
    font-size: 13.5px;
  }

  .device-identity {
    display: flex;
    flex-flow: column nowrap;
    gap: 8px;
    padding: 10px 12px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .identity-row {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
  }

  .identity-label {
    color: var(--journal-muted);
    white-space: nowrap;
  }

  .alias-input {
    flex: 1;
    min-width: 180px;
    max-width: 320px;
    padding: 4px 8px;
    font-size: 12.5px;
    color: var(--journal-ink);
    background-color: var(--journal-paper);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    outline: none;

    &:focus {
      border-color: var(--journal-accent);
    }
  }

  .list-item {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px 16px;
    padding: 12px 14px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);

    &.current {
      border-color: color-mix(in srgb, var(--journal-accent) 32%, var(--journal-line));
    }
  }

  .content {
    display: flex;
    flex: 1 1 260px;
    flex-flow: column nowrap;
    gap: 6px;
    min-width: 0;
  }

  .sub-row {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 12px;
  }

  .id {
    font-size: 13px;
    font-weight: 600;
    color: var(--journal-ink);
    word-break: break-all;
  }

  .ip {
    font-size: 12.5px;
    color: var(--journal-muted);
    user-select: text;
    font-variant-numeric: tabular-nums;
  }

  .meta-times {
    display: flex;
    flex-flow: row wrap;
    gap: 4px 16px;
  }

  .time {
    display: flex;
    flex-flow: row nowrap;
    gap: 4px;
    font-size: 12.5px;
    color: var(--journal-muted);

    time {
      color: var(--journal-ink);
      font-variant-numeric: tabular-nums;
    }
  }

  .ua {
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--journal-muted);
    word-break: break-word;
    user-select: text;
  }

  .btns {
    flex: none;
  }

  .current-session {
    display: inline-flex;
    align-items: center;
    padding: 3px 10px;
    font-size: 12px;
    font-weight: 600;
    color: var(--journal-accent);
    background-color: var(--journal-accent-soft);
    border-radius: 999px;
  }
</style>
