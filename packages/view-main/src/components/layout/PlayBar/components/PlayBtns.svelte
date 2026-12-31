<script lang="ts">
  import { skipNext, skipPrev, togglePlay } from '@/modules/player/actions'
  import { playing } from '@/modules/player/reactive.svelte'
  import { t } from '@/plugins/i18n'
</script>

<div class="container">
  <button type="button" class="btn step" aria-label={$t('player__prev')} onclick={async () => skipPrev()}>
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24">
      <use xlink:href="#icon-skip-prev" />
    </svg>
  </button>
  <button
    type="button"
    class="btn toggle"
    aria-label={$playing ? $t('player__pause') : $t('player__play')}
    onclick={togglePlay}
  >
    {#if $playing}
      <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24">
        <use xlink:href="#icon-pause" />
      </svg>
    {:else}
      <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24">
        <use xlink:href="#icon-play" />
      </svg>
    {/if}
  </button>
  <button type="button" class="btn step" aria-label={$t('player__next')} onclick={async () => skipNext()}>
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24">
      <use xlink:href="#icon-skip-next" />
    </svg>
  </button>
</div>

<style lang="less">
  .container {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 8px;
    align-items: center;
  }

  .btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    padding: 0;
    cursor: pointer;
    border: 1px solid transparent;
    transition:
      background-color 0.16s ease,
      color 0.16s ease,
      transform 0.12s ease;

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .step {
    width: 34px;
    height: 34px;
    color: var(--journal-ink);
    background: transparent;
    border-radius: 50%;

    &:hover {
      color: var(--journal-accent);
      background: var(--journal-wash-soft);
    }

    &:active {
      background: var(--journal-wash);
    }
  }

  .toggle {
    width: 40px;
    height: 40px;
    color: var(--journal-accent-ink);
    background: var(--journal-accent-gradient);
    border-radius: 50%;
    box-shadow: var(--journal-accent-glow);
    transition:
      transform 0.16s cubic-bezier(0.22, 1, 0.36, 1),
      box-shadow 0.16s ease,
      filter 0.16s ease;

    &:hover {
      background: var(--journal-accent-gradient-hover);
      transform: translateY(-1px) scale(1.03);
    }

    &:active {
      background: var(--journal-accent-active);
      transform: scale(0.95);
    }
  }

  @media (max-width: 768px) {
    .container {
      gap: 4px;
    }
    .step {
      width: 36px;
      height: 36px;
    }
    .toggle {
      width: 40px;
      height: 40px;
    }
  }

  @media (forced-colors: active) {
    .toggle {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
    }
  }
</style>
