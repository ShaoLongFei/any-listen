<script lang="ts">
  import Logo from './Logo.svelte'
  import ControlBtns from './ControlBtns.svelte'
  import SearchInput from './SearchInput.svelte'
  import { windowDarg } from '@/shared/browser/widnow.svelte'
</script>

<header
  class="toolbar"
  class:drag-no-any-modal={import.meta.env.VITE_IS_DESKTOP}
  {@attach import.meta.env.VITE_IS_WEB ? windowDarg : undefined}
>
  <div class="search-tools">
    <SearchInput />
  </div>
  {#if import.meta.env.VITE_IS_DESKTOP && import.meta.env.VITE_IS_MAC}
    <Logo />
  {:else}
    <ControlBtns />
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
  @media (max-width: 650px) {
    .toolbar {
      gap: 6px;
      padding-left: 52px;
      padding-right: 4px;
    }
    .search-tools {
      gap: 6px;
    }
  }
</style>
