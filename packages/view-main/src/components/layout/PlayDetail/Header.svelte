<script lang="ts">
  import { setMaximized, windowDarg } from '@/shared/browser/widnow.svelte'
  import { t } from '@/plugins/i18n'
  import { setShowPlayDetail } from '@/modules/playDetail/store/action'
  import { useIsFullscreen } from '@/modules/app/reactive.svelte'
  import { setFullScreen } from '@/modules/app/store/action'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { updateSetting } from '@/modules/setting/store/action'

  const fullscreenState = useIsFullscreen()
  const showAmbientComments = useSettingValue('playDetail.showAmbientComments')
  const toggleAmbientComments = () => {
    void updateSetting({ 'playDetail.showAmbientComments': !showAmbientComments.val })
  }
</script>

{#snippet content()}
  <div class="header-inner">
    <div class="brand-kicker">
      <span class="brand-name">Any Listen</span>
      <span class="sep" aria-hidden="true">·</span>
      <span class="kicker-label">{$t('journal.title')}</span>
    </div>
    <div class="control-btn no-drag">
      <button
        type="button"
        class="wall-toggle-btn"
        class:active={showAmbientComments.val}
        aria-pressed={showAmbientComments.val}
        title={$t('play_detail.ambient_wall_toggle')}
        onclick={toggleAmbientComments}
      >
        {$t('play_detail.ambient_wall_label')}
      </button>
      {#if import.meta.env.VITE_IS_DESKTOP}
        {#if fullscreenState.isFullscreen}
          <button
            type="button"
            class="icon-btn"
            data-click-hide
            aria-label={$t('fullscreen_exit')}
            onclick={() => {
              setFullScreen(false)
            }}
          >
            <svg version="1.1" width="16" height="16" viewBox="0 0 24 24">
              <use xlink:href="#icon-window-fullscreen-exit" />
            </svg>
          </button>
        {/if}
      {/if}
      {#if import.meta.env.VITE_IS_WEB}
        <button
          type="button"
          class="icon-btn"
          data-click-hide
          aria-label={fullscreenState.isFullscreen ? $t('maximized_exit') : $t('maximized')}
          onclick={() => {
            setMaximized(!fullscreenState.isFullscreen)
          }}
        >
          <svg version="1.1" width="16" height="16" viewBox="0 0 24 24">
            <use xlink:href={fullscreenState.isFullscreen ? '#icon-window-restore' : '#icon-window-maximize'} />
          </svg>
        </button>
      {/if}
      <button
        type="button"
        class="icon-btn hide-btn"
        data-click-hide
        aria-label={$t('play_detail.hide_tip')}
        onclick={() => {
          setShowPlayDetail(false)
        }}
      >
        <svg version="1.1" width="14" height="14" viewBox="0 0 30.727 30.727">
          <use xlink:href="#icon-window-hide" />
        </svg>
      </button>
    </div>
  </div>
{/snippet}

{#if import.meta.env.VITE_IS_DESKTOP}
  <header class="header drag-no-modal">
    {@render content()}
  </header>
{:else}
  <header class="header" {@attach windowDarg}>
    {@render content()}
  </header>
{/if}

<style lang="less">
  .header {
    position: relative;
    z-index: 2;
    flex: none;
    width: 100%;
    height: 48px;
    border-bottom: 1px solid var(--journal-line);
    background-color: var(--journal-paper);
  }

  .header-inner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 100%;
    padding: 0 clamp(14px, 3vw, 28px);
  }

  .brand-kicker {
    display: inline-flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  .brand-name {
    font-family: var(--journal-serif);
    font-size: 16px;
    font-weight: 700;
    color: var(--journal-ink);
    letter-spacing: -0.01em;
  }

  .sep {
    color: var(--journal-muted);
    opacity: 0.5;
  }

  .kicker-label {
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: var(--journal-accent);
  }

  .control-btn {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .wall-toggle-btn {
    height: 26px;
    padding: 0 9px;
    font-size: 11.5px;
    color: var(--journal-muted);
    background: transparent;
    border: 1px solid var(--journal-line);
    border-radius: 999px;
    cursor: pointer;
    transition: background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease;

    &:hover {
      color: var(--journal-ink);
      background-color: var(--journal-wash-soft);
    }

    &.active {
      color: var(--journal-accent);
      background-color: var(--journal-wash);
      border-color: rgba(136, 52, 73, 0.35);
    }
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    color: var(--journal-muted);
    cursor: pointer;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--journal-radius-sm);
    transition:
      background-color 0.16s ease,
      color 0.16s ease,
      border-color 0.16s ease;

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
</style>
