<script lang="ts">
  import { useIsFullscreen } from '@/modules/app/reactive.svelte'
  import { t } from '@/plugins/i18n'
  import { setMaximized } from '@/shared/browser/widnow.svelte'
  // import { link, location } from '@/plugins/routes'
  import { closeWindow } from '@/shared/ipc/app'
  // import { isFullscreen } from '@/store'

  const fullscreenState = useIsFullscreen()

  const handleClose = () => {
    void closeWindow()
  }
</script>

<div class="control">

  <button
    type="button"
    class="btn fullscreen"
    data-click-hide
    aria-pressed={fullscreenState.isFullscreen}
    aria-label={fullscreenState.isFullscreen ? $t('maximized_exit') : $t('maximized')}
    onclick={() => {
      setMaximized(!fullscreenState.isFullscreen)
    }}
  >
    <svg version="1.1" height="60%" viewBox="0 0 24 24">
      <use xlink:href={fullscreenState.isFullscreen ? '#icon-window-restore' : '#icon-window-maximize'} />
    </svg>
  </button>
  <button type="button" class="btn close" data-click-hide aria-label={$t('logout')} onclick={handleClose}>
    <svg version="1.1" height="60%" viewBox="0 0 24 24">
      <use xlink:href="#icon-logout" />
    </svg>
  </button>
</div>

<style>
  .control { display: flex; flex: none; align-items: center; gap: 2px; padding: 0 8px; }
  .btn {
    display: grid; place-items: center; width: 32px; height: 32px; padding: 0;
    color: var(--journal-muted); background: transparent; border: 0; border-radius: 5px; cursor: pointer;
  }
  .btn svg { width: 16px; height: 16px; }
  .btn:hover, .btn:global(.hover) { color: var(--journal-accent); background: var(--journal-side); }
  .close:hover, .close:global(.hover) { color: var(--journal-paper); background: var(--journal-accent); }
  .btn:focus-visible { outline: 2px solid var(--journal-accent); outline-offset: -2px; }
  @media (max-width: 650px) { .control { padding: 0 3px; } }
</style>
