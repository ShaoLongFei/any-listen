<script lang="ts">
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { updateSetting } from '@/modules/setting/store/action'
  import { t } from '@/plugins/i18n'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import CoverSquare from './CoverSquare.svelte'
  import CoverCD from './CoverCD.svelte'

  const coverStyle = useSettingValue('playDetail.coverStyle')
  const isVinyl = $derived(coverStyle.val === 'cd')

  const toggleCoverStyle = () => {
    void updateSetting({ 'playDetail.coverStyle': isVinyl ? 'square' : 'cd' })
  }
</script>

<div class="cover-wrap">
  {#if isVinyl}
    <CoverCD />
  {:else}
    <CoverSquare />
  {/if}
  <button
    type="button"
    class="mode-toggle"
    onclick={toggleCoverStyle}
    aria-label={isVinyl ? $t('play_detail.cover_mode_sleeve') : $t('play_detail.cover_mode_vinyl')}
    title={isVinyl ? $t('play_detail.cover_mode_sleeve') : $t('play_detail.cover_mode_vinyl')}
  >
    <SvgIcon name={isVinyl ? 'music_library' : 'vinyl'} />
    <span>{isVinyl ? $t('play_detail.cover_mode_sleeve_short') : $t('play_detail.cover_mode_vinyl_short')}</span>
  </button>
</div>

<style lang="less">
  .cover-wrap {
    position: relative;
    width: 100%;
    max-width: 320px;

    &:hover .mode-toggle,
    &:focus-within .mode-toggle {
      opacity: 1;
    }
  }

  .mode-toggle {
    position: absolute;
    right: 10px;
    bottom: 10px;
    z-index: 3;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 26px;
    padding: 0 9px;
    font-family: var(--journal-sans);
    font-size: 11.5px;
    font-weight: 500;
    color: var(--journal-ink);
    background: rgba(250, 246, 237, 0.88);
    backdrop-filter: blur(6px);
    border: 1px solid var(--journal-line);
    border-radius: 999px;
    box-shadow: var(--journal-shadow-sm);
    cursor: pointer;
    opacity: 0.72;
    transition:
      opacity 0.18s ease,
      color 0.16s ease,
      border-color 0.16s ease,
      background-color 0.16s ease;

    :global(svg) {
      width: 13px;
      height: 13px;
    }

    &:hover {
      color: var(--journal-accent);
      background: var(--journal-surface);
      border-color: var(--journal-line-strong);
    }

    &:focus-visible {
      opacity: 1;
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  @media (max-width: 720px) {
    .cover-wrap {
      width: 84px;
      max-width: 84px;
    }

    .mode-toggle {
      display: none;
    }
  }
</style>
