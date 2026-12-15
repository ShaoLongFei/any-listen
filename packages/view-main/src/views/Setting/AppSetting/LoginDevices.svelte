<script lang="ts">
  import TitleContent from '../components/TitleContent.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'
  import { getLoginDevices, removeLoginDevice } from '@/modules/app/store/action'
  import { i18n, t } from '@/plugins/i18n'
  import { dateFormat } from '@/shared'
  import { onMount } from 'svelte'

  let list = $state.raw<Array<AnyListen.LoginDevice & { isCurrent: boolean }>>([])

  const iniList = () => {
    void getLoginDevices().then(({ list: l, currentId }) => {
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
    iniList()
  })
</script>

<TitleContent name={$t('settings__security_login_devices')}>
  <div class="settings-login-devices">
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
