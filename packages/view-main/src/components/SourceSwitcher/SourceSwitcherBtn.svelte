<script lang="ts">
  import { activeQuality, playMusicInfo } from '@/modules/player/reactive.svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { t } from '@/plugins/i18n'

  import {
    formatQualityShort,
    getPlatformI18nKey,
    sourceSwitcher,
  } from './sourceSwitcher.svelte'

  let { compact = false }: { compact?: boolean } = $props()

  const playQualitySetting = useSettingValue('player.playQuality')

  let currentTrack = $derived($playMusicInfo?.musicInfo ?? null)
  let platformName = $derived.by(() => {
    const src = currentTrack?.meta.source
    if (!src) return ''
    const key = getPlatformI18nKey(src)
    return key ? $t(key) : src.toUpperCase()
  })
  let qualityLabel = $derived(formatQualityShort($activeQuality || playQualitySetting.val))
</script>

{#if currentTrack}
  <button
    type="button"
    class="source-pill-btn"
    class:compact
    aria-label={$t('source_switcher.trigger_aria')}
    title={$t('source_switcher.title')}
    onclick={(evt) => {
      evt.stopPropagation()
      void sourceSwitcher.open(currentTrack)
    }}
  >
    <svg
      class="swap-icon"
      viewBox="0 0 24 24"
      width="13"
      height="13"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M16 3l4 4-4 4" />
      <path d="M20 7H4" />
      <path d="M8 21l-4-4 4-4" />
      <path d="M4 17h16" />
    </svg>
    <span class="label">
      {platformName}{#if qualityLabel}<span class="sep" aria-hidden="true"> · </span><span class="quality">{qualityLabel}</span>{/if}
    </span>
    {#if !compact}
      <span class="action-tag">{$t('source_switcher.switch_label')}</span>
    {/if}
  </button>
{/if}

<style lang="less">
  .source-pill-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    padding: 4px 10px;
    border: 1px solid var(--journal-line);
    border-radius: 999px;
    background: var(--journal-surface);
    color: var(--journal-muted);
    font-size: 11.5px;
    font-weight: 500;
    line-height: 1.2;
    white-space: nowrap;
    cursor: pointer;
    transition:
      color 0.16s ease,
      border-color 0.16s ease,
      background-color 0.16s ease;

    &:hover {
      color: var(--journal-accent);
      border-color: color-mix(in srgb, var(--journal-accent) 45%, var(--journal-line));
      background: var(--journal-wash-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }

    &.compact {
      padding: 3px 8px;
      font-size: 11px;
      gap: 4px;
    }
  }

  .swap-icon {
    flex: none;
    opacity: 0.85;
  }

  .label {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sep {
    opacity: 0.6;
  }

  .quality {
    font-family: var(--journal-mono);
    font-size: 10.5px;
  }

  .action-tag {
    padding-left: 4px;
    margin-left: 2px;
    border-left: 1px solid var(--journal-line);
    color: var(--journal-accent);
    font-weight: 600;
  }
</style>
