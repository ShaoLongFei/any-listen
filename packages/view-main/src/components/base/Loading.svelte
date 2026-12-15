<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { fade } from 'svelte/transition'
  import Btn from './Btn.svelte'
  import SvgIcon from './SvgIcon.svelte'

  let {
    loading,
    error,
    errorMessage,
    onreload,
  }: {
    loading: boolean
    error: boolean
    errorMessage?: string
    onreload?: () => void
  } = $props()
</script>

{#if loading}
  <div class="loading" role="status" aria-live="polite" in:fade={{ delay: 250, duration: 180 }} out:fade={{ duration: 160 }}>
    <div class="content">
      <span class="spinner" aria-hidden="true"></span>
      <p class="msg">{$t('list_loading')}</p>
    </div>
  </div>
{/if}
{#if error}
  <div class="error" role="alert" transition:fade={{ duration: 160 }}>
    <div class="content">
      <p class="msg">{errorMessage ? $t('list_error_message', { msg: errorMessage }) : $t('list_error')}</p>
      {#if onreload}
        <Btn
          icontext
          onclick={() => {
            onreload?.()
          }}
        >
          <SvgIcon name="refresh" />
          {$t('list_reload')}
        </Btn>
      {/if}
    </div>
  </div>
{/if}

<style lang="less">
  .loading,
  .error {
    position: absolute;
    inset: 0;
    z-index: 4;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;

    &::before {
      position: absolute;
      inset: 0;
      content: '';
      background-color: color-mix(in srgb, var(--journal-paper) 86%, transparent);
    }
  }

  .content {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: 12px;
    align-items: center;
    max-width: 380px;
    text-align: center;
  }

  .msg {
    font-size: 14px;
    line-height: 1.5;
    color: var(--journal-muted);
  }

  .error .msg {
    color: var(--journal-ink);
  }

  .spinner {
    width: 22px;
    height: 22px;
    border: 2px solid var(--journal-line);
    border-top-color: var(--journal-accent);
    border-radius: 50%;
    animation: journal-spin 0.8s linear infinite;
  }

  @keyframes journal-spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
