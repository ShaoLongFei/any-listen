<script lang="ts">
  import Icons from '@/components/layout/Icons.svelte'
  import AppLayout from '@/components/layout/index.svelte'
  import Loading from '@/components/layout/Loading.svelte'
  import { useAppAeady } from '@/modules/app/reactive.svelte'
  import { skinState } from '@/modules/theme/skinController.svelte'
  import { initPwa } from '@/utils/pwa'
  import { onMount } from 'svelte'

  const appReady = useAppAeady()

  onMount(() => {
    document.getElementById('root')!.style.display = 'block'
    if (import.meta.env.VITE_IS_WEB && !import.meta.env.VITE_IS_DESKTOP) {
      return initPwa()
    }
    return undefined
  })
</script>

{#if skinState.meta.hasBackdrop}
  <div
    class="skin-backdrop"
    aria-hidden="true"
    style:background={skinState.meta.previewGradient}
  >
    {#if skinState.backdropUrl && !skinState.backdropFailed}
      <img
        class="skin-backdrop-img"
        src={skinState.backdropUrl}
        alt=""
        decoding="async"
        onerror={() => {
          skinState.backdropFailed = true
        }}
      />
    {/if}
    <div class="skin-backdrop-scrim"></div>
  </div>
{/if}

<div id="container" class="view-container">
  <Icons />
  {#if import.meta.env.VITE_IS_DESKTOP}
    {#if appReady.appAeady}
      <AppLayout />
    {/if}
  {/if}
  {#if import.meta.env.VITE_IS_WEB}
    {#if appReady.appAeady}
      <AppLayout />
    {:else}
      <Loading />
    {/if}
  {/if}
</div>

<style lang="less">
  .skin-backdrop {
    position: absolute;
    inset: 0;
    z-index: 0;
    overflow: hidden;
    pointer-events: none;
  }

  .skin-backdrop-img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: right center;
  }

  .skin-backdrop-scrim {
    position: absolute;
    inset: 0;
    background: var(--journal-backdrop-scrim);
  }
</style>
