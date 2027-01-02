<script lang="ts">
  import { t } from '@/plugins/i18n'
  import Image from '@/components/base/Image.svelte'
  import { musicInfo } from '@/modules/player/reactive.svelte'
  import { loadImageUrl } from '@/modules/player/store/playerActions'
  import { playerState } from '@/modules/player/store/state'

  let {
    direction,
    ariaLabel,
    onclick,
    oncontextmenu,
  }: {
    direction: 'up' | 'down'
    ariaLabel: string
    onclick: () => void
    oncontextmenu?: (event: MouseEvent) => void
  } = $props()

  let pic = $derived($musicInfo.pic)
  let lastRefreshedKey = ''

  const handleCoverError = () => {
    const active = playerState.playMusicInfo
    if (!active || !pic) return
    const key = `${active.musicInfo.id}:${pic}`
    if (lastRefreshedKey === key) return
    lastRefreshedKey = key
    void loadImageUrl(active, true)
  }
</script>

<div class="cover-detail-toggle">
  <button
    type="button"
    aria-label={ariaLabel}
    data-ignore-tip
    class="btn"
    {onclick}
    {oncontextmenu}
  >
    <Image decoding="auto" loading="eager" src={pic} alt={$musicInfo.name || $t('journal.idle')} onerror={handleCoverError} />
    <span
      class="hover-overlay"
      class:is-up={direction === 'up'}
      class:is-down={direction === 'down'}
      aria-hidden="true"
    >
      <svg
        class="chevron"
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        {#if direction === 'up'}
          <path d="M6 15l6-6 6 6" />
        {:else}
          <path d="M6 9l6 6 6-6" />
        {/if}
      </svg>
    </span>
  </button>
</div>

<style lang="less">
  .cover-detail-toggle {
    flex: none;
    width: 48px;
    height: 48px;
  }

  .btn {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    padding: 0;
    cursor: pointer;
    background: none;
    border: none;
    border-radius: var(--journal-radius-sm);
    overflow: hidden;
    transition: transform 0.14s ease;

    &:active {
      transform: scale(0.97);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }

    &:hover .hover-overlay,
    &:focus-visible .hover-overlay {
      opacity: 1;
    }

    &:hover .hover-overlay .chevron,
    &:focus-visible .hover-overlay .chevron {
      transform: translateY(0);
    }
  }

  .hover-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    background: var(--journal-overlay-scrim);
    border-radius: inherit;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.16s ease;
  }

  .chevron {
    display: block;
    transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .hover-overlay.is-up .chevron {
    transform: translateY(3px);
  }

  .hover-overlay.is-down .chevron {
    transform: translateY(-3px);
  }

  @media (prefers-reduced-motion: reduce) {
    .btn,
    .hover-overlay,
    .chevron {
      transition: none;
    }

    .hover-overlay.is-up .chevron,
    .hover-overlay.is-down .chevron {
      transform: none;
    }
  }
</style>
