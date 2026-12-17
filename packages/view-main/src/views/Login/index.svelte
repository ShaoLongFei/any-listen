<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import { connectIPC } from '@/modules'
  import { appEvent } from '@/modules/app/store/event'
  import { t, i18n } from '@/plugins/i18n'
  import { IPC_CODE } from '@any-listen/common/constants'
  import { onMount } from 'svelte'

  let errorMessage = $state('')
  let submitting = $state(false)
  let deviceBadge = $state('')

  const loadDeviceBadge = () => {
    try {
      const alias = localStorage.getItem('ANY_LISTEN_DEVICE_LABEL')?.trim()
      if (alias) {
        deviceBadge = alias
        return
      }
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)
        if (key?.startsWith('ANY_LISTEN_DEVICE_ID_')) {
          const val = localStorage.getItem(key)
          if (val) {
            deviceBadge = val.length > 16 ? `${val.slice(0, 10)}…${val.slice(-4)}` : val
            return
          }
        }
      }
    } catch {}
  }

  const handleEnterCurrent = () => {
    errorMessage = ''
    submitting = true
    connectIPC()
  }

  const handleSwitchNew = () => {
    errorMessage = ''
    submitting = true
    connectIPC(IPC_CODE.newDeviceAuth)
  }

  onMount(() => {
    loadDeviceBadge()
    return appEvent.on('connectFailed', (message) => {
      submitting = false
      switch (message) {
        case IPC_CODE.abnormalDisconnection:
          errorMessage = i18n.t('login.abnormal_disconnection')
          break
        case IPC_CODE.authFailed:
          errorMessage = i18n.t('login.auth_failed')
          break
        case IPC_CODE.msgBlockedIp:
          errorMessage = i18n.t('login.blocked_ip')
          break
        default:
          errorMessage = message
          break
      }
    })
  })
</script>

<div class="view-container login-page">
  <section class="login-card" aria-labelledby="login-brand-title">
    <div class="login-kicker">{$t('journal.title')}</div>
    <h1 id="login-brand-title" class="login-title">Any Listen</h1>
    <p class="login-subtitle">{$t('login.device_subtitle')}</p>
    {#if deviceBadge}
      <div class="login-device-badge">{$t('login.current_device_id')}<span>{deviceBadge}</span></div>
    {/if}
    <div class="login-actions">
      <Btn variant="primary" disabled={submitting} onclick={handleEnterCurrent}>{$t('login.enter_device')}</Btn>
      <Btn disabled={submitting} onclick={handleSwitchNew}>{$t('login.switch_new_device')}</Btn>
    </div>
    {#if errorMessage}
      <p class="login-error" role="alert">{errorMessage}</p>
    {/if}
  </section>
</div>

<style lang="less">
  .login-page {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    padding: 20px;
    background-color: var(--journal-paper);
    color: var(--journal-ink);
  }

  .login-card {
    display: flex;
    flex-direction: column;
    width: min(400px, 100%);
    padding: 32px 28px 28px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-top: 3px solid var(--journal-accent);
    border-radius: var(--journal-radius-lg);
    box-shadow: var(--journal-shadow-md);
  }

  .login-kicker {
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.08em;
    color: var(--journal-accent);
    text-align: center;
  }

  .login-title {
    margin: 6px 0 0;
    font-family: var(--journal-serif);
    font-size: 28px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--journal-ink);
    text-align: center;
  }

  .login-subtitle {
    margin: 10px 0 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--journal-muted);
    text-align: center;
  }

  .login-device-badge {
    margin: 12px auto 0;
    padding: 4px 10px;
    font-size: 12px;
    color: var(--journal-muted);
    background-color: var(--journal-paper);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);

    span {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: var(--journal-ink);
    }
  }

  .login-actions {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
    width: 100%;
    margin-top: 24px;

    :global(.btn) {
      width: 100%;
      justify-content: center;
    }
  }

  .login-error {
    margin: 14px 0 0;
    padding: 8px 12px;
    font-size: 13px;
    line-height: 1.45;
    color: var(--journal-danger);
    background-color: var(--journal-error-wash);
    border: 1px solid color-mix(in srgb, var(--journal-danger) 28%, transparent);
    border-radius: var(--journal-radius-sm);
  }
</style>
