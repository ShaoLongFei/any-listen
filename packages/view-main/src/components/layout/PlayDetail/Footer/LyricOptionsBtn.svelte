<script lang="ts">
  import PopupBtn from '@/components/material/PopupBtn.svelte'
  import { t } from '@/plugins/i18n'
  import LyricOptionsPanel from '../RightLyric/components/LyricOptionsPanel.svelte'
</script>

<PopupBtn aria-label={$t('play_detail.lyric_options')}>
  <div class="trigger-label" aria-hidden="true">Aa</div>
  {#snippet content()}
    <LyricOptionsPanel inPopup />
  {/snippet}
</PopupBtn>

<style lang="less">
  .trigger-label {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    font-family: var(--journal-serif);
    font-size: 13.5px;
    font-weight: 600;
    line-height: 1;
    color: var(--journal-muted);
    border-radius: var(--journal-radius-sm);
    transition:
      color 0.16s ease,
      background-color 0.16s ease;

    &:hover {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
    }
  }
</style>
