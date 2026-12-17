<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { showMusicComment } from '@/modules/player/store/actions'
</script>

<button type="button" class="footer-icon-btn" onclick={showMusicComment} aria-label={$t('music_comment_btn')} title={$t('music_comment_btn')}>
  <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24">
    <use xlink:href="#icon-chat" />
  </svg>
</button>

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
