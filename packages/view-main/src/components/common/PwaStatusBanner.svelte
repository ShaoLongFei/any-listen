<script lang="ts">
  import { onMount } from 'svelte'
  import {
    applyPwaUpdate,
    dismissPwaUpdate,
    getPwaStatus,
    subscribePwaStatus,
    type PwaStatusSnapshot,
  } from '@/utils/pwa'
  import { _locale } from '@/plugins/i18n'

  let status = $state<PwaStatusSnapshot>(getPwaStatus())

  onMount(() => subscribePwaStatus((next) => {
    status = next
  }))

  const isZh = $derived($_locale.startsWith('zh'))
  const showUpdate = $derived(status.updateAvailable && !status.updateDismissed)
  const visible = $derived(status.offline || status.reconnecting || showUpdate)
</script>

{#if import.meta.env.VITE_IS_WEB && visible}
  <div class="pwa-banner-wrap" role="status" aria-live="polite">
    {#if status.offline}
      <div class="pwa-pill offline">
        <span class="dot" aria-hidden="true"></span>
        <span class="msg">
          {isZh ? '当前处于离线模式 · 已缓存的曲库与下载仍可播放' : 'Offline mode · Cached shell & downloads remain available'}
        </span>
      </div>
    {:else if status.reconnecting}
      <div class="pwa-pill reconnecting">
        <span class="dot" aria-hidden="true"></span>
        <span class="msg">
          {isZh ? '网络已恢复，正在同步连接…' : 'Connection restored · Reconnecting…'}
        </span>
      </div>
    {:else if showUpdate}
      <div class="pwa-pill update">
        <span class="dot" aria-hidden="true"></span>
        <span class="msg">
          {isZh ? 'Any Listen 有新版本可用' : 'A new version of Any Listen is ready'}
        </span>
        <button type="button" class="action-btn" onclick={applyPwaUpdate}>
          {isZh ? '立即刷新' : 'Refresh'}
        </button>
        <button
          type="button"
          class="dismiss-btn"
          aria-label={isZh ? '关闭提示' : 'Dismiss'}
          onclick={dismissPwaUpdate}
        >
          ×
        </button>
      </div>
    {/if}
  </div>
{/if}

<style lang="less">
  .pwa-banner-wrap {
    position: fixed;
    left: 50%;
    bottom: 96px;
    z-index: 60;
    transform: translateX(-50%);
    max-width: calc(100vw - 24px);
    pointer-events: none;
  }

  .pwa-pill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 7px 12px;
    font-size: 12.5px;
    line-height: 1.35;
    color: var(--journal-ink);
    background: var(--journal-modal-glass);
    backdrop-filter: blur(12px);
    border: 1px solid var(--journal-line-strong);
    border-radius: 999px;
    box-shadow: var(--journal-shadow-md);
    pointer-events: auto;
  }

  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--journal-accent);
  }

  .offline .dot {
    background: var(--journal-warning);
  }

  .reconnecting .dot {
    background: var(--journal-success);
  }

  .msg {
    min-width: 0;
  }

  .action-btn {
    flex: none;
    padding: 3px 10px;
    font-size: 12px;
    font-weight: 600;
    color: var(--journal-accent-ink);
    background: var(--journal-accent);
    border: none;
    border-radius: 999px;
    cursor: pointer;
    transition: background-color 0.14s ease;

    &:hover {
      background: var(--journal-accent-hover);
    }
  }

  .dismiss-btn {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 22px;
    height: 22px;
    padding: 0;
    font-size: 15px;
    line-height: 1;
    color: var(--journal-muted);
    background: transparent;
    border: none;
    border-radius: 50%;
    cursor: pointer;

    &:hover {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
    }
  }

  @media (max-width: 768px) {
    .pwa-banner-wrap {
      bottom: calc(126px + env(safe-area-inset-bottom, 0px));
    }

    .pwa-pill {
      padding: 6px 11px;
      font-size: 12px;
    }
  }
</style>
