<script lang="ts">
  import NextPreparation from '@/components/common/NextPreparation.svelte'
  import Portal from '@/components/base/Portal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'
  import { playList } from '@/modules/player/reactive.svelte'
  import { i18n, t } from '@/plugins/i18n'
  import QueueList from './QueueList.svelte'
  import { clearQueue } from './shared'
  import { tick } from 'svelte'
  import { fade } from 'svelte/transition'

  let open = $state(false)
  let triggerBtn = $state<HTMLButtonElement | null>(null)
  let drawerEl = $state<HTMLElement | null>(null)
  let previousFocus: HTMLElement | null = null

  const openDrawer = () => {
    previousFocus = (document.activeElement as HTMLElement) ?? triggerBtn
    open = true
    void tick().then(() => {
      drawerEl?.focus({ preventScroll: true })
    })
  }

  const closeDrawer = () => {
    if (!open) return
    open = false
    const target = previousFocus ?? triggerBtn
    previousFocus = null
    void tick().then(() => {
      if (target && target.isConnected) {
        target.focus({ preventScroll: true })
      }
    })
  }

  const handleToggle = () => {
    if (open) closeDrawer()
    else openDrawer()
  }

  const handleClearQueue = async () => {
    if (!$playList.length) return
    const confirmed = await showSimpleConfirmModal(i18n.t('playlist__clear_confirm'), {
      cancelBtn: i18n.t('cancel_button_text'),
      confirmBtn: i18n.t('confirm_button_text'),
    })
    if (!confirmed) return
    await clearQueue()
  }

  const handleKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeDrawer()
    }
  }
</script>

<button
  bind:this={triggerBtn}
  type="button"
  class="queue-trigger"
  class:active={open}
  aria-label={$t('player__list')}
  aria-expanded={open}
  aria-controls="journal-queue-drawer"
  onclick={handleToggle}
>
  <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 192 192">
    <use xlink:href="#icon-playlist" />
  </svg>
</button>

{#if open}
  <Portal to="#root">
    <div
      class="queue-overlay"
      role="presentation"
      transition:fade={{ duration: 150 }}
      onclick={(e) => {
        if (e.target === e.currentTarget) closeDrawer()
      }}
    >
      <aside
        id="journal-queue-drawer"
        bind:this={drawerEl}
        class="queue-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={$t('playlist__queue')}
        tabindex="-1"
        onkeydown={handleKeydown}
      >
        <div class="sheet-handle" aria-hidden="true"><span></span></div>
        <header class="drawer-header">
          <div class="drawer-title-group">
            <h3>{$t('playlist__queue')}</h3>
            <span class="count-pill">{$playList.length}</span>
          </div>
          <div class="drawer-actions">
            {#if $playList.length}
              <Btn min variant="ghost" onclick={handleClearQueue}>
                {$t('playlist__clear')}
              </Btn>
            {/if}
            <button
              type="button"
              class="close-btn"
              aria-label={$t('btn_cancel')}
              onclick={closeDrawer}
            >
              <SvgIcon name="multiply" />
            </button>
          </div>
        </header>

        <div class="drawer-prep">
          <NextPreparation />
        </div>

        <div class="drawer-body">
          <QueueList onlocate={closeDrawer} />
        </div>
      </aside>
    </div>
  </Portal>
{/if}

<style lang="less">
  .queue-trigger {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    color: var(--journal-muted);
    background: transparent;
    border: none;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      color 0.16s ease,
      background-color 0.16s ease;

    &:hover {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
    }

    &.active {
      color: var(--journal-accent);
      background: var(--journal-accent-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .queue-overlay {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: flex;
    justify-content: flex-end;
    align-items: stretch;
    background-color: rgba(50, 45, 41, 0.24);
  }

  .queue-drawer {
    display: flex;
    flex-flow: column nowrap;
    width: min(420px, 92vw);
    height: 100%;
    color: var(--journal-ink);
    background-color: var(--journal-surface);
    border-left: 1px solid var(--journal-line);
    box-shadow: var(--journal-shadow-lg);
    outline: none;
  }

  .sheet-handle {
    display: none;
    justify-content: center;
    padding: 8px 0 2px;

    span {
      width: 36px;
      height: 4px;
      border-radius: 999px;
      background-color: var(--journal-line-strong);
    }
  }

  .drawer-header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 14px 16px 12px;
    border-bottom: 1px solid var(--journal-line);
  }

  .drawer-title-group {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;

    h3 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: 17px;
      font-weight: 700;
      color: var(--journal-ink);
    }
  }

  .count-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 20px;
    padding: 0 7px;
    font-size: 11.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--journal-accent);
    background-color: var(--journal-accent-soft);
    border-radius: 999px;
  }

  .drawer-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
  }

  .close-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    color: var(--journal-muted);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;

    :global(svg) {
      width: 15px;
      height: 15px;
    }

    &:hover {
      color: var(--journal-ink);
      background-color: var(--journal-wash-soft);
      border-color: var(--journal-line);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }

  .drawer-prep {
    flex: none;
    padding: 0 16px;

    &:not(:empty) {
      padding: 8px 16px;
      background-color: var(--journal-paper);
      border-bottom: 1px solid var(--journal-line);
    }
  }

  .drawer-body {
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    min-height: 0;
    overflow: hidden;
  }

  @media (max-width: 650px) {
    .queue-overlay {
      align-items: flex-end;
      justify-content: stretch;
    }

    .queue-drawer {
      width: 100%;
      height: min(74vh, 560px);
      border-left: none;
      border-top: 1px solid var(--journal-line);
      border-radius: 14px 14px 0 0;
    }

    .sheet-handle {
      display: flex;
    }

    .drawer-header {
      padding: 8px 16px 12px;
    }
  }
</style>
