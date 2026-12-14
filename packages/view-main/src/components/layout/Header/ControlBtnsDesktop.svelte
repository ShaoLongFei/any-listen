<script lang="ts">
  import { appEvent } from '@/modules/app/store/event'
  import { t } from '@/plugins/i18n'
  // import { link, location } from '@/plugins/routes'
  import { closeWindow, minWindow } from '@/shared/ipc/app'
  import { onMount } from 'svelte'
  let domBtns = $state<HTMLDivElement>()

  // import { isFullscreen } from '@/store'

  onMount(() => {
    const getBtnEl = (el: HTMLElement | null): HTMLButtonElement | null => {
      return el ? (el.tagName == 'BUTTON' ? (el as HTMLButtonElement) : getBtnEl(el.parentNode as HTMLElement | null)) : null
    }
    const handleMouseover = (event: MouseEvent) => {
      const btn = getBtnEl(event.target as HTMLElement)
      if (!btn) return
      btn.classList.add('hover')
    }
    const handleMouseout = (event: MouseEvent) => {
      const btn = getBtnEl(event.target as HTMLElement)
      if (!btn) return
      btn.classList.remove('hover')
    }

    const unsub = appEvent.on('focus', () => {
      if (!domBtns) return
      for (const node of domBtns.childNodes) {
        if ((node as HTMLElement).tagName != 'BUTTON') continue
        ;(node as HTMLElement).classList.remove('hover')
      }
    })
    domBtns!.addEventListener('mouseover', handleMouseover)
    domBtns!.addEventListener('mouseout', handleMouseout)
    return () => {
      unsub()
      domBtns!.removeEventListener('mouseover', handleMouseover)
      domBtns!.removeEventListener('mouseout', handleMouseout)
    }
  })
</script>

<div class="control no-drag" bind:this={domBtns}>

  <button type="button" class="btn min" data-click-hide aria-label={$t('min')} onclick={minWindow}>
    <svg version="1.1" class="svg" viewBox="0 0 24 24">
      <use xlink:href="#icon-window-minimize-2" />
    </svg>
  </button>
  <button type="button" class="btn close" data-click-hide aria-label={$t('close')} onclick={closeWindow}>
    <svg version="1.1" class="svg" viewBox="0 0 24 24">
      <use xlink:href="#icon-window-close-2" />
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
