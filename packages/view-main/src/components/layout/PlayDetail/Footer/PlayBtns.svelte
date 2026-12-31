<script lang="ts">
  import { skipNext, skipPrev, togglePlay } from '@/modules/player/actions'
  import { playing } from '@/modules/player/reactive.svelte'
  import { t } from '@/plugins/i18n'
</script>

<div class="play-btns">
  <button type="button" class="nav-btn" aria-label={$t('player__prev')} onclick={async () => skipPrev()}>
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24">
      <use xlink:href="#icon-skip-prev" />
    </svg>
  </button>
  <button
    type="button"
    class="primary-btn"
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
  <button type="button" class="nav-btn" aria-label={$t('player__next')} onclick={async () => skipNext()}>
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24">
      <use xlink:href="#icon-skip-next" />
    </svg>
  </button>
</div>

<style lang="less">
  .play-btns {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 14px;
    align-items: center;
  }

  .nav-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    padding: 0;
    color: var(--journal-ink);
    cursor: pointer;
    background: transparent;
    border: none;
    border-radius: 50%;
    transition: background-color 0.16s ease, color 0.16s ease;

    &:hover {
      color: var(--journal-accent);
      background-color: var(--journal-wash-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .primary-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    padding: 0;
    color: var(--journal-accent-ink);
    cursor: pointer;
    background: var(--journal-accent-gradient);
    border: none;
    border-radius: 50%;
    box-shadow: var(--journal-accent-glow);
    transition:
      transform 0.16s cubic-bezier(0.22, 1, 0.36, 1),
      box-shadow 0.16s ease;

    &:hover {
      background: var(--journal-accent-gradient-hover);
      transform: translateY(-1px) scale(1.04);
    }

    &:active {
      background: var(--journal-accent-active);
      transform: scale(0.95);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  @media (max-width: 650px) {
    .play-btns {
      gap: 24px;
    }

    .nav-btn {
      width: 40px;
      height: 40px;
    }

    .primary-btn {
      width: 46px;
      height: 46px;
    }
  }
</style>
