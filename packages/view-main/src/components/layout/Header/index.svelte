<script lang="ts">
  import Logo from './Logo.svelte'
  import ControlBtns from './ControlBtns.svelte'
  import SearchInput from './SearchInput.svelte'
  import { windowDarg } from '@/shared/browser/widnow.svelte'
</script>

<header class="toolbar" class:drag-no-any-modal={import.meta.env.VITE_IS_DESKTOP} {@attach import.meta.env.VITE_IS_WEB ? windowDarg : undefined}>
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
    gap: 16px;
    height: @height-toolbar;
    padding-left: clamp(12px, 2vw, 28px);
    color: var(--journal-ink);
    background: var(--journal-paper);
    border-bottom: 1px solid var(--journal-line);
  }
  .search-tools { display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; max-width: 38rem; }
  @media (max-width: 650px) {
    .toolbar, .search-tools { gap: 5px; }
  }
</style>
