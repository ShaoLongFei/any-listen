<script lang="ts">
  import Logo from './Logo.svelte'
  import ControlBtns from './ControlBtns.svelte'
  import SearchInput from './SearchInput.svelte'
  import { openCommandPalette } from '@/components/CommandPalette/state.svelte'
  import { _locale } from '@/plugins/i18n'

  const isZh = $derived($_locale.startsWith('zh'))
  const isMac =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
  const shortcutLabel = isMac ? '⌘K' : 'Ctrl K'
</script>

<header class="toolbar" class:drag-no-any-modal={import.meta.env.VITE_IS_DESKTOP}>
  <div class="search-tools">
    <SearchInput />
    <button
      type="button"
      class="cmdk-trigger no-drag"
      aria-label={isZh ? '打开命令面板' : 'Open command palette'}
      title={isZh ? `命令面板 (${shortcutLabel})` : `Command Palette (${shortcutLabel})`}
      onclick={() => openCommandPalette()}
    >
      <kbd>{shortcutLabel}</kbd>
    </button>
  </div>
  {#if import.meta.env.VITE_IS_DESKTOP}
    {#if import.meta.env.VITE_IS_MAC}
      <Logo />
    {:else}
      <ControlBtns />
    {/if}
  {/if}
</header>

<style lang="less">
  .toolbar {
    position: relative;
    z-index: 2;
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    height: @height-toolbar;
    padding: 0 8px 0 clamp(14px, 2vw, 28px);
    color: var(--journal-ink);
    background: var(--journal-toolbar-glass);
    backdrop-filter: blur(var(--journal-glass-blur));
    border-bottom: 1px solid var(--journal-line);
  }
  .search-tools {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 10px;
    min-width: 0;
    max-width: 38rem;
  }
  .cmdk-trigger {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    height: 30px;
    padding: 0 8px;
    color: var(--journal-muted);
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      color 0.14s ease,
      border-color 0.14s ease,
      background-color 0.14s ease;

    kbd {
      font-family: var(--journal-mono);
      font-size: 11.5px;
      font-weight: 500;
      line-height: 1;
      letter-spacing: 0.02em;
      white-space: nowrap;
    }

    &:hover {
      color: var(--journal-accent);
      background: var(--journal-wash-soft);
      border-color: var(--journal-line-strong);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }
  @media (max-width: 768px) {
    .toolbar {
      gap: 6px;
      padding-left: 52px;
      padding-right: 8px;
      padding-top: env(safe-area-inset-top, 0px);
    }
    .search-tools {
      gap: 6px;
      max-width: 100%;
    }
    .cmdk-trigger {
      height: 32px;
      padding: 0 7px;
    }
  }
  @media (max-width: 420px) {
    .cmdk-trigger {
      display: none;
    }
  }
</style>
