<script lang="ts">
  import { t } from '@/plugins/i18n'
  import LyricCardModal from './LyricCardModal.svelte'

  let visible = $state(false)
</script>

<button
  type="button"
  class="footer-icon-btn"
  aria-label={$t('play_detail.postcard_btn')}
  title={$t('play_detail.postcard_btn')}
  onclick={() => {
    visible = true
  }}
>
  <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24">
    <use xlink:href="#icon-postcard" />
  </svg>
</button>

<LyricCardModal bind:visible />

<style lang="less">
  .footer-icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    color: var(--journal-muted);
    background: transparent;
    border: 0;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      color 0.16s ease,
      background-color 0.16s ease;

    &:hover {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }
</style>
