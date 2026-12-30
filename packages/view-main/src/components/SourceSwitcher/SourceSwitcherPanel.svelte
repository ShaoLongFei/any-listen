<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import { activeQuality } from '@/modules/player/reactive.svelte'
  import { t } from '@/plugins/i18n'

  import {
    formatQualityShort,
    getPlatformI18nKey,
    sourceSwitcher,
  } from './sourceSwitcher.svelte'

  const platformLabel = (platform: string): string => {
    const key = getPlatformI18nKey(platform)
    return key ? $t(key) : platform.toUpperCase()
  }

  const latencyTier = (latencyMs: number | null): 'fast' | 'medium' | 'slow' | 'unknown' => {
    if (latencyMs === null) return 'unknown'
    if (latencyMs <= 160) return 'fast'
    if (latencyMs <= 420) return 'medium'
    return 'slow'
  }

  const statusLabel = (status: AnyListen.IPCMusic.TrackSourceCandidateStatus): string => {
    switch (status) {
      case 'cached':
        return $t('source_switcher.status_cached')
      case 'ready':
        return $t('source_switcher.status_ready')
      case 'preview_blocked':
        return $t('source_switcher.status_preview_blocked')
      case 'unavailable':
        return $t('source_switcher.status_unavailable')
    }
  }

  let activePlatform = $derived(sourceSwitcher.track?.meta.source ?? '')
  let activeQualityLabel = $derived(formatQualityShort($activeQuality))
</script>

<Modal
  bind:visible={sourceSwitcher.visible}
  title={$t('source_switcher.title')}
  width="min(560px, calc(100vw - 28px))"
  minwidth="min(320px, calc(100vw - 28px))"
  maxheight="82vh"
  onclose={() => {
    sourceSwitcher.close()
  }}
>
  <div class="panel">
    {#if sourceSwitcher.track}
      <div class="track-banner">
        <div class="track-meta">
          <div class="track-title" title={sourceSwitcher.track.name}>{sourceSwitcher.track.name}</div>
          <div class="track-sub">
            <span class="track-singer">{sourceSwitcher.track.singer}</span>
            {#if activePlatform}
              <span class="dot" aria-hidden="true">·</span>
              <span class="active-pill" data-platform={activePlatform}>
                {platformLabel(activePlatform)}{#if activeQualityLabel} · {activeQualityLabel}{/if}
              </span>
            {/if}
          </div>
        </div>
        <button
          type="button"
          class="refresh-btn"
          disabled={sourceSwitcher.loading}
          aria-label={$t('source_switcher.action_refresh')}
          title={$t('source_switcher.action_refresh')}
          onclick={() => {
            void sourceSwitcher.refresh()
          }}
        >
          <svg
            class:spinning={sourceSwitcher.loading}
            viewBox="0 0 24 24"
            width="15"
            height="15"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <polyline points="21 3 21 9 15 9" />
          </svg>
          <span>{$t('source_switcher.action_refresh')}</span>
        </button>
      </div>
    {/if}

    <div class="preference-bar">
      <label class="remember-toggle">
        <input
          type="checkbox"
          bind:checked={sourceSwitcher.rememberPreference}
        />
        <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
        <span class="remember-copy">
          <span class="remember-title">{$t('source_switcher.remember_label')}</span>
          <span class="remember-desc">{$t('source_switcher.remember_desc')}</span>
        </span>
      </label>

      {#if sourceSwitcher.preference}
        <div class="saved-pref">
          <span class="saved-pill">
            ★ {platformLabel(sourceSwitcher.preference.platform)}
          </span>
          <button
            type="button"
            class="clear-pref-btn"
            onclick={() => {
              void sourceSwitcher.clearSavedPreference()
            }}
          >
            {$t('source_switcher.action_clear_pref')}
          </button>
        </div>
      {/if}
    </div>

    <div class="candidate-list" role="list">
      {#if sourceSwitcher.loading && sourceSwitcher.candidates.length === 0}
        <div class="loading-state" role="status">
          <div class="loading-label">{$t('source_switcher.loading')}</div>
          {#each [0, 1, 2] as idx (idx)}
            <div class="skeleton-card" aria-hidden="true">
              <div class="skeleton-line wide"></div>
              <div class="skeleton-line narrow"></div>
            </div>
          {/each}
        </div>
      {:else if sourceSwitcher.error && sourceSwitcher.candidates.length === 0}
        <div class="empty-state">
          <p>{$t('source_switcher.error')}</p>
          <button
            type="button"
            class="retry-btn"
            onclick={() => {
              void sourceSwitcher.refresh()
            }}
          >
            {$t('source_switcher.action_retry')}
          </button>
        </div>
      {:else if sourceSwitcher.candidates.length === 0}
        <div class="empty-state">
          <p>{$t('source_switcher.empty')}</p>
        </div>
      {:else}
        {#each sourceSwitcher.candidates as cand (`${cand.platform}:${cand.musicId}`)}
          {@const candKey = `${cand.platform}:${cand.musicId}`}
          {@const isSwitching = sourceSwitcher.switchingKey === candKey}
          {@const disabled = cand.status === 'unavailable' || cand.isCurrent || sourceSwitcher.switchingKey !== null}
          <button
            type="button"
            role="listitem"
            class="candidate-card"
            class:is-current={cand.isCurrent}
            class:is-preferred={cand.isPreferred}
            class:is-unavailable={cand.status === 'unavailable'}
            class:is-preview-blocked={cand.status === 'preview_blocked'}
            disabled={disabled}
            onclick={() => {
              void sourceSwitcher.selectCandidate(cand)
            }}
          >
            <div class="cand-main">
              <div class="cand-top">
                <span class="platform-badge" data-platform={cand.platform}>
                  {platformLabel(cand.platform)}
                </span>
                <span class="cand-name" title={cand.name}>{cand.name}</span>
                {#if cand.bestQuality}
                  <span class="quality-badge" data-quality={cand.bestQuality}>
                    {formatQualityShort(cand.bestQuality)}
                  </span>
                {/if}
                {#if cand.isCurrent}
                  <span class="current-badge">{$t('source_switcher.badge_current')}</span>
                {/if}
                {#if cand.isPreferred}
                  <span class="pref-badge">★ {$t('source_switcher.badge_preferred')}</span>
                {/if}
              </div>

              <div class="cand-bottom">
                <span class="cand-artist">
                  {cand.singer}{#if cand.albumName} · {cand.albumName}{/if}
                </span>
                <div class="cand-metrics">
                  {#if cand.interval}
                    <span class="metric mono">{cand.interval}</span>
                  {/if}
                  <span class="metric latency" data-tier={latencyTier(cand.latencyMs)}>
                    <span class="latency-dot" aria-hidden="true"></span>
                    {cand.latencyMs !== null ? `${cand.latencyMs} ms` : $t('source_switcher.latency_unknown')}
                  </span>
                  {#if cand.healthScore > 0}
                    <span class="metric mono health">
                      {$t('source_switcher.health_label', { score: Math.round(cand.healthScore * 100) })}
                    </span>
                  {/if}
                </div>
              </div>
            </div>

            <div class="cand-side">
              <span class="status-pill" data-status={cand.status}>
                {statusLabel(cand.status)}
              </span>
              {#if !cand.isCurrent && cand.status !== 'unavailable'}
                <span class="switch-cta">
                  {isSwitching ? '...' : $t('source_switcher.action_switch')}
                </span>
              {/if}
            </div>
          </button>
        {/each}
      {/if}
    </div>
  </div>
</Modal>

<style lang="less">
  .panel {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--journal-paper);
    color: var(--journal-ink);
  }

  .track-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 16px 12px;
    border-bottom: 1px solid var(--journal-line);
    background: var(--journal-surface);
  }

  .track-meta {
    min-width: 0;
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .track-title {
    font-family: var(--journal-serif);
    font-size: 16px;
    font-weight: 700;
    line-height: 1.3;
    color: var(--journal-ink);
    .mixin-ellipsis-1();
  }

  .track-sub {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--journal-muted);
    min-width: 0;
  }

  .track-singer {
    .mixin-ellipsis-1();
  }

  .dot {
    color: var(--journal-subtle);
  }

  .active-pill {
    flex: none;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: var(--journal-wash);
    color: var(--journal-accent);
  }

  .refresh-btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 10px;
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    background: var(--journal-paper);
    color: var(--journal-muted);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition:
      color 0.16s ease,
      border-color 0.16s ease,
      background-color 0.16s ease;

    &:hover:not(:disabled) {
      color: var(--journal-ink);
      border-color: var(--journal-line-strong);
      background: var(--journal-wash-soft);
    }

    &:disabled {
      opacity: 0.6;
      cursor: wait;
    }

    svg.spinning {
      animation: spin 0.9s linear infinite;
    }
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  .preference-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 16px;
    background: var(--journal-side);
    border-bottom: 1px solid var(--journal-line);
  }

  .remember-toggle {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    cursor: pointer;
    user-select: none;

    input {
      position: absolute;
      opacity: 0;
      width: 1px;
      height: 1px;
      pointer-events: none;
    }
  }

  .switch-track {
    position: relative;
    flex: none;
    width: 34px;
    height: 19px;
    border-radius: 999px;
    background: var(--journal-line-strong);
    transition: background-color 0.18s ease;
  }

  .switch-thumb {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 15px;
    height: 15px;
    border-radius: 50%;
    background: var(--journal-surface);
    box-shadow: 0 1px 2px rgb(0 0 0 / 22%);
    transition: transform 0.18s ease;
  }

  .remember-toggle input:checked + .switch-track {
    background: var(--journal-accent);
  }

  .remember-toggle input:checked + .switch-track .switch-thumb {
    transform: translateX(15px);
  }

  .remember-toggle input:focus-visible + .switch-track {
    outline: 2px solid var(--journal-focus);
    outline-offset: 2px;
  }

  .remember-copy {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .remember-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--journal-ink);
  }

  .remember-desc {
    font-size: 11px;
    color: var(--journal-muted);
  }

  .saved-pref {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .saved-pill {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--journal-wash);
    color: var(--journal-accent);
    font-size: 11px;
    font-weight: 600;
  }

  .clear-pref-btn {
    padding: 2px 7px;
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-xs);
    background: transparent;
    color: var(--journal-muted);
    font-size: 11px;
    cursor: pointer;

    &:hover {
      color: var(--journal-error);
      border-color: var(--journal-error);
    }
  }

  .candidate-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 16px 16px;
    overflow-y: auto;
    max-height: 52vh;
  }

  .loading-state {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .loading-label {
    font-size: 12px;
    color: var(--journal-muted);
    padding-bottom: 2px;
  }

  .skeleton-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px;
    border-radius: var(--journal-radius-md);
    border: 1px solid var(--journal-line);
    background: var(--journal-surface);
  }

  .skeleton-line {
    height: 12px;
    border-radius: 4px;
    background: var(--journal-wash-soft);

    &.wide {
      width: 68%;
    }
    &.narrow {
      width: 42%;
    }
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 28px 16px;
    text-align: center;
    color: var(--journal-muted);
    font-size: 13px;

    p {
      margin: 0;
    }
  }

  .retry-btn {
    padding: 6px 14px;
    border: 1px solid var(--journal-accent);
    border-radius: var(--journal-radius-sm);
    background: var(--journal-accent);
    color: var(--journal-accent-ink);
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;

    &:hover {
      background: var(--journal-accent-hover);
    }
  }

  .candidate-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    padding: 11px 13px;
    text-align: left;
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    background: var(--journal-surface);
    color: var(--journal-ink);
    cursor: pointer;
    transition:
      border-color 0.16s ease,
      background-color 0.16s ease,
      transform 0.12s ease;

    &:hover:not(:disabled) {
      border-color: var(--journal-accent);
      background: var(--journal-wash-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }

    &.is-current {
      border-color: var(--journal-accent);
      background: color-mix(in srgb, var(--journal-accent) 7%, var(--journal-surface));
      cursor: default;
    }

    &.is-unavailable {
      opacity: 0.56;
      cursor: not-allowed;
    }

    &.is-preview-blocked {
      border-color: color-mix(in srgb, var(--journal-warning) 45%, var(--journal-line));
    }
  }

  .cand-main {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .cand-top {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .platform-badge {
    flex: none;
    padding: 2px 7px;
    border-radius: var(--journal-radius-xs);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.01em;
    background: var(--journal-wash);
    color: var(--journal-ink);

    &[data-platform='wy'] {
      background: color-mix(in srgb, #c63737 14%, var(--journal-surface));
      color: #b43131;
    }
    &[data-platform='tx'] {
      background: color-mix(in srgb, #2e8b57 14%, var(--journal-surface));
      color: #257348;
    }
    &[data-platform='kg'] {
      background: color-mix(in srgb, #2a70c8 14%, var(--journal-surface));
      color: #225ca6;
    }
    &[data-platform='kw'] {
      background: color-mix(in srgb, #b87c1e 15%, var(--journal-surface));
      color: #8f6015;
    }
    &[data-platform='mg'] {
      background: color-mix(in srgb, #9b3e82 14%, var(--journal-surface));
      color: #832f6d;
    }
  }

  .cand-name {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--journal-ink);
    .mixin-ellipsis-1();
  }

  .quality-badge {
    flex: none;
    padding: 1px 6px;
    border-radius: var(--journal-radius-xs);
    font-family: var(--journal-mono);
    font-size: 10.5px;
    font-weight: 600;
    border: 1px solid var(--journal-line-strong);
    color: var(--journal-muted);
    background: var(--journal-paper);

    &[data-quality='flac'],
    &[data-quality='flac24bit'],
    &[data-quality='wav'],
    &[data-quality='master'],
    &[data-quality='dolby'] {
      border-color: color-mix(in srgb, var(--journal-accent) 40%, var(--journal-line));
      color: var(--journal-accent);
      background: color-mix(in srgb, var(--journal-accent) 8%, var(--journal-surface));
    }
  }

  .current-badge {
    flex: none;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
    background: var(--journal-accent);
    color: var(--journal-accent-ink);
  }

  .pref-badge {
    flex: none;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
    background: var(--journal-warning-wash);
    color: var(--journal-warning);
  }

  .cand-bottom {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 12px;
    font-size: 11.5px;
    color: var(--journal-muted);
  }

  .cand-artist {
    min-width: 0;
    flex: 1 1 140px;
    .mixin-ellipsis-1();
  }

  .cand-metrics {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex: none;
  }

  .metric {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    color: var(--journal-subtle);

    &.mono {
      font-family: var(--journal-mono);
      font-variant-numeric: tabular-nums;
    }
  }

  .latency-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--journal-subtle);
  }

  .latency[data-tier='fast'] {
    color: var(--journal-success);
    .latency-dot {
      background: var(--journal-success);
    }
  }

  .latency[data-tier='medium'] {
    color: var(--journal-warning);
    .latency-dot {
      background: var(--journal-warning);
    }
  }

  .latency[data-tier='slow'] {
    color: var(--journal-error);
    .latency-dot {
      background: var(--journal-error);
    }
  }

  .cand-side {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 5px;
  }

  .status-pill {
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
    white-space: nowrap;

    &[data-status='cached'] {
      background: var(--journal-success-wash);
      color: var(--journal-success);
    }
    &[data-status='ready'] {
      background: var(--journal-wash-soft);
      color: var(--journal-muted);
    }
    &[data-status='preview_blocked'] {
      background: var(--journal-warning-wash);
      color: var(--journal-warning);
    }
    &[data-status='unavailable'] {
      background: var(--journal-error-wash);
      color: var(--journal-error);
    }
  }

  .switch-cta {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--journal-accent);
  }
</style>
