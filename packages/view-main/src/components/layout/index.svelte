<script lang="ts">
  import Aside from '@/components/layout/Aside/index.svelte'
  import Header from '@/components/layout/Header/index.svelte'
  import Main from '@/components/layout/Main.svelte'
  import PlayBar from '@/components/layout/PlayBar/index.svelte'
  import PlayDetail from '@/components/layout/PlayDetail/index.svelte'
  import DownloadQualityModal from '@/components/common/DownloadQualityModal.svelte'
  import SourceSwitcherPanel from '@/components/SourceSwitcher/SourceSwitcherPanel.svelte'
  import CommandPalette from '@/components/CommandPalette/CommandPalette.svelte'
  import PwaStatusBanner from '@/components/common/PwaStatusBanner.svelte'
</script>

<div id="app-main">
  <Aside />
  <div id="app-right">
    <Header />
    <Main />
  </div>
</div>
<PlayBar />
<PlayDetail />
<DownloadQualityModal />
<SourceSwitcherPanel />
<CommandPalette />
{#if import.meta.env.VITE_IS_WEB}
  <PwaStatusBanner />
{/if}

<style lang="less">
  #app-main {
    position: relative;
    z-index: 1;
    display: flex;
    flex: auto;
    flex-flow: row nowrap;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
  }
  #app-right {
    position: relative;
    display: flex;
    // border-left: 2px solid var(--color-border);

    flex: 1 1 auto;
    flex-flow: column nowrap;
    min-width: 0;
    max-width: 100%;

    // border-top-left-radius: @radius-border;
    // border-bottom-left-radius: @radius-border;
    overflow: hidden;
    // box-shadow: 0px 0px 4px rgba(0, 0, 0, 0.1);

    // &:before {
    //   .mixin-after();
    //   left: 0;
    //   top: 0;
    //   width: 100%;
    //   height: 100%;
    //   transition: background-color @transition-normal;
    //   background-color: var(--color-main-background);
    //   opacity: .9;
    //   // z-index: -1;
    // }
  }
  @media (max-width: 768px) {
    #app-main {
      flex-direction: column;
    }
    #app-right {
      min-height: 0;
    }
  }
</style>
