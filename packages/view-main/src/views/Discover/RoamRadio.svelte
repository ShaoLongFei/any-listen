<script lang="ts">
  import { onMount } from 'svelte'
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { musicInfo, playInfo, playing, playList, playMusicInfo } from '@/modules/player/reactive.svelte'
  import { playerState } from '@/modules/player/store/state'
  import {
    getTrackRoamReason,
    getUpcomingRoamTracks,
    isRoamListId,
    loadRoamProfile,
    roamDislikeCurrent,
    roamFromCurrentTrack,
    roamLikeCurrent,
    roamNext,
    roamState,
    startRoam,
    switchRoamMode,
    toggleColdTag,
    toggleRoamPlay,
  } from '@/modules/roam/index.svelte'

  const MODES: Array<{ id: Exclude<AnyListen.IPCPlayer.RoamMode, 'seed'>; label: string; desc: string }> = [
    { id: 'default', label: '默认漫游', desc: '共现相似 + 熟悉回味 + 探索平衡' },
    { id: 'familiar', label: '熟悉味道', desc: '偏重常听与久未重温' },
    { id: 'explore', label: '探索发现', desc: '过滤已收藏，专挖新鲜曲目' },
  ]

  const isRoamActive = $derived(isRoamListId($playInfo.listId))
  const isRoamPlaying = $derived(isRoamActive && $playing)
  const currentTrack = $derived(isRoamActive ? $playMusicInfo?.musicInfo ?? null : null)
  const currentPic = $derived(isRoamActive ? $musicInfo.pic || currentTrack?.meta.picUrl || null : null)
  const currentReason = $derived(currentTrack ? getTrackRoamReason(currentTrack.id) : null)
  const canSeedFromCurrent = $derived(Boolean($playMusicInfo?.musicInfo && !isRoamActive))
  const upcomingTracks = $derived(
    isRoamActive ? getUpcomingRoamTracks($playList, $playMusicInfo, playerState.dislikeIds, 3) : []
  )
  const showColdPicker = $derived(
    !isRoamActive && roamState.profile != null && !roamState.profile.hasTasteHistory
  )

  onMount(() => {
    void loadRoamProfile()
  })
</script>

<section class="roam-radio" aria-label="私人漫游电台">
  <div class="roam-head">
    <div class="roam-title-group">
      <div class="roam-badge">
        <SvgIcon name="dj" />
        <span>私人漫游</span>
        {#if isRoamActive}
          <span class="live-dot" aria-hidden="true"></span>
        {/if}
      </div>
      <p class="roam-subtitle">
        {#if roamState.pivotedNotice}
          <span class="pivot-notice">{roamState.pivotedNotice}</span>
        {:else if isRoamActive && roamState.seedSummary}
          {roamState.seedSummary}
          {#if roamState.degraded}
            <span class="degraded-tag">（降级兜底）</span>
          {/if}
        {:else if roamState.profile?.hasTasteHistory}
          基于你本地的 {roamState.profile.libraryCount} 首收藏与收听记录实时共现选歌
          {#if roamState.profile.topTags.length}
            · 偏好：{roamState.profile.topTags.slice(0, 3).join(' / ')}
          {/if}
        {:else}
          无限私人电台 · 根据完播、切歌、红心与点踩即时调权
        {/if}
      </p>
    </div>

    <div class="roam-modes" role="tablist" aria-label="漫游模式">
      {#each MODES as modeItem (modeItem.id)}
        <button
          type="button"
          role="tab"
          aria-selected={roamState.mode === modeItem.id}
          class="mode-btn"
          class:active={roamState.mode === modeItem.id}
          title={modeItem.desc}
          disabled={roamState.loading}
          onclick={() => void switchRoamMode(modeItem.id)}
        >
          {modeItem.label}
        </button>
      {/each}
    </div>
  </div>

  {#if roamState.error}
    <div class="roam-error" role="alert">
      <span>{roamState.error}</span>
      <button type="button" class="retry-inline" onclick={() => void startRoam({ mode: roamState.mode })}>重试</button>
    </div>
  {/if}

  <div class="roam-body">
    <div class="roam-main">
      <div class="roam-cover">
        {#if currentPic}
          <Image src={currentPic} alt={currentTrack?.name ?? '私人漫游'} />
        {:else}
          <div class="cover-placeholder" aria-hidden="true">
            <svg viewBox="0 0 74 74" fill="none" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <linearGradient id="roamBgGrad" x1="0" y1="0" x2="74" y2="74" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#A24259" />
                  <stop offset="55%" stop-color="#7B2B3F" />
                  <stop offset="100%" stop-color="#531A29" />
                </linearGradient>
                <radialGradient id="roamGlow" cx="12%" cy="12%" r="75%">
                  <stop offset="0%" stop-color="#FFEAD8" stop-opacity="0.24" />
                  <stop offset="100%" stop-color="#FFEAD8" stop-opacity="0" />
                </radialGradient>
                <radialGradient id="roamDiscGrad" cx="38%" cy="38%" r="70%">
                  <stop offset="0%" stop-color="#3A272D" />
                  <stop offset="58%" stop-color="#211519" />
                  <stop offset="100%" stop-color="#160E11" />
                </radialGradient>
                <linearGradient id="roamLabelGrad" x1="22" y1="31" x2="43" y2="52" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stop-color="#FDF1E1" />
                  <stop offset="100%" stop-color="#E3C099" />
                </linearGradient>
                <filter id="roamDiscShadow" x="-20%" y="-20%" width="140%" height="140%">
                  <feDropShadow dx="0" dy="2.2" stdDeviation="2.5" flood-color="#1F0910" flood-opacity="0.36" />
                </filter>
              </defs>
              <rect width="74" height="74" rx="14" fill="url(#roamBgGrad)" />
              <rect width="74" height="74" rx="14" fill="url(#roamGlow)" />
              <!-- Subtle Roam signal waves -->
              <path d="M22.2 12.1 A10.4 10.4 0 0 1 16.5 22.8" stroke="#FFF1E0" stroke-opacity="0.42" stroke-width="1.35" stroke-linecap="round" />
              <path d="M29.4 11.2 A17.8 17.8 0 0 1 19.7 29.5" stroke="#FFF1E0" stroke-opacity="0.22" stroke-width="1.35" stroke-linecap="round" />
              <!-- Vinyl record disc -->
              <g filter="url(#roamDiscShadow)">
                <circle cx="32.6" cy="41.4" r="25.2" fill="url(#roamDiscGrad)" />
              </g>
              <circle cx="32.6" cy="41.4" r="24.7" stroke="#FFF1E2" stroke-opacity="0.22" stroke-width="0.85" />
              <circle cx="32.6" cy="41.4" r="21.1" stroke="#FFF1E2" stroke-opacity="0.11" stroke-width="0.7" />
              <circle cx="32.6" cy="41.4" r="17.9" stroke="#FFF1E2" stroke-opacity="0.11" stroke-width="0.7" />
              <circle cx="32.6" cy="41.4" r="14.6" stroke="#FFF1E2" stroke-opacity="0.11" stroke-width="0.7" />
              <!-- Dual specular vinyl sheen arcs -->
              <path d="M17.8 29.2 A19.1 19.1 0 0 1 30.8 22.4" stroke="#FFEAD5" stroke-opacity="0.24" stroke-width="2.6" stroke-linecap="round" />
              <path d="M47.4 53.6 A19.1 19.1 0 0 1 34.4 60.4" stroke="#FFEAD5" stroke-opacity="0.24" stroke-width="2.6" stroke-linecap="round" />
              <!-- Champagne-ivory center label -->
              <circle cx="32.6" cy="41.4" r="10.6" fill="url(#roamLabelGrad)" />
              <circle cx="32.6" cy="41.4" r="7.8" stroke="var(--journal-accent)" stroke-opacity="0.6" stroke-width="1" />
              <circle cx="32.6" cy="41.4" r="2.6" fill="#471825" />
              <!-- Minimalist champagne-gold tonearm -->
              <circle cx="59.2" cy="17" r="4.8" fill="#FFF2E2" fill-opacity="0.24" />
              <circle cx="59.2" cy="17" r="3.1" fill="#F3DEC4" />
              <path d="M59.2 17 L57.7 35.5 L50.3 44.4" stroke="#F5E3CC" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
              <circle cx="50.3" cy="44.4" r="2.3" fill="#FFF6EB" />
            </svg>
          </div>
        {/if}
      </div>

      <div class="roam-now">
        {#if currentTrack}
          <div class="now-top">
            <strong class="track-title" title={currentTrack.name}>{currentTrack.name}</strong>
            {#if currentReason}
              <span class="reason-pill" title={currentReason.detail ?? currentReason.label}>
                {currentReason.label}
                {#if currentReason.detail}
                  · {currentReason.detail}
                {/if}
              </span>
            {/if}
          </div>
          <span class="track-artist" title={currentTrack.singer}>
            {currentTrack.singer}
            {#if currentTrack.meta.albumName}
              <span class="album-sep">·</span>
              {currentTrack.meta.albumName}
            {/if}
          </span>
        {:else}
          <strong class="track-title">开启私人漫游</strong>
          <span class="track-artist">
            {roamState.loading
              ? '正在分析口味并生成歌单共现队列…'
              : '点击播放立即进入无限电台，队列自动预热无卡顿切歌'}
          </span>
        {/if}

        <div class="roam-controls">
          <button
            type="button"
            class="ctrl-primary"
            disabled={roamState.loading}
            onclick={() => void toggleRoamPlay()}
          >
            <SvgIcon name={isRoamPlaying ? 'pause' : 'play'} />
            <span>
              {#if roamState.loading}
                选歌中…
              {:else if isRoamPlaying}
                暂停漫游
              {:else if isRoamActive}
                继续漫游
              {:else}
                开始漫游
              {/if}
            </span>
          </button>

          {#if isRoamActive}
            <button
              type="button"
              class="ctrl-icon"
              title="下一首（15秒内切歌将自动降低当前风格权重）"
              aria-label="下一首"
              disabled={roamState.loading}
              onclick={() => void roamNext()}
            >
              <SvgIcon name="skip-next" />
            </button>
            <button
              type="button"
              class="ctrl-icon"
              class:liked={$musicInfo.collect}
              title={$musicInfo.collect ? '取消收藏' : '喜欢（强化同类推荐）'}
              aria-label="喜欢"
              onclick={() => void roamLikeCurrent()}
            >
              <SvgIcon name={$musicInfo.collect ? 'love-filled' : 'love'} />
            </button>
            <button
              type="button"
              class="ctrl-icon danger"
              title="不再推荐这首歌并切歌"
              aria-label="不再推荐"
              onclick={() => void roamDislikeCurrent()}
            >
              <SvgIcon name="unavailable" />
            </button>
            <button
              type="button"
              class="ctrl-ghost"
              title="立即重新抽取一批新口味"
              disabled={roamState.loading}
              onclick={() => void startRoam({ mode: roamState.mode === 'seed' ? 'default' : roamState.mode })}
            >
              <SvgIcon name="refresh" />
              <span>换一批</span>
            </button>
          {:else if canSeedFromCurrent}
            <button
              type="button"
              class="ctrl-ghost"
              disabled={roamState.loading}
              onclick={() => void roamFromCurrentTrack()}
              title={`基于《${$playMusicInfo?.musicInfo.name ?? ''}》开启单曲漫游`}
            >
              <SvgIcon name="tune" />
              <span>从《{$playMusicInfo?.musicInfo.name}》漫游</span>
            </button>
          {/if}
        </div>
      </div>
    </div>

    {#if isRoamActive && upcomingTracks.length > 0}
      <div class="roam-upcoming">
        <div class="upcoming-head">
          <span>接下来播</span>
          {#if roamState.replenishing}
            <span class="replenish-tag">后台补货中…</span>
          {/if}
        </div>
        <ul class="upcoming-list">
          {#each upcomingTracks as nextTrack (nextTrack.id)}
            {@const reason = getTrackRoamReason(nextTrack.id)}
            <li class="upcoming-item">
              <div class="upcoming-meta">
                <span class="upcoming-name" title={nextTrack.name}>{nextTrack.name}</span>
                <span class="upcoming-artist" title={nextTrack.singer}>{nextTrack.singer}</span>
              </div>
              {#if reason}
                <span class="upcoming-reason">{reason.label}</span>
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>

  {#if showColdPicker && roamState.profile?.starterTags.length}
    <div class="cold-picker">
      <span class="cold-label">还没听够几首歌？选 1~4 个想听的风格立即开播：</span>
      <div class="cold-tags">
        {#each roamState.profile.starterTags as tag (tag)}
          <button
            type="button"
            class="tag-chip"
            class:selected={roamState.selectedColdTags.includes(tag)}
            onclick={() => toggleColdTag(tag)}
          >
            {tag}
          </button>
        {/each}
      </div>
    </div>
  {/if}
</section>

<style lang="less">
  .roam-radio {
    margin-bottom: 22px;
    padding: 18px 20px;
    border-radius: 12px;
    border: 1px solid var(--journal-line, rgba(128, 128, 128, 0.2));
    background: var(--journal-surface, rgba(255, 255, 255, 0.55));
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .roam-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .roam-title-group {
    min-width: 0;
    flex: 1 1 280px;
  }

  .roam-badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: var(--journal-accent, #883449);

    :global(svg) {
      width: 15px;
      height: 15px;
    }
  }

  .live-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--journal-accent, #883449);
    display: inline-block;
  }

  .roam-subtitle {
    margin: 4px 0 0;
    font-size: 12.5px;
    color: var(--journal-muted, #71645c);
    line-height: 1.45;
  }

  .pivot-notice {
    color: var(--journal-accent, #883449);
    font-weight: 600;
  }

  .degraded-tag {
    opacity: 0.75;
  }

  .roam-modes {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 3px;
    border-radius: 8px;
    background: var(--journal-wash-soft);
  }

  .mode-btn {
    border: none;
    background: transparent;
    color: var(--journal-muted, #71645c);
    font-size: 12.5px;
    font-weight: 500;
    padding: 5px 11px;
    border-radius: 6px;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;

    &:hover:not(:disabled) {
      color: var(--journal-ink, #322d29);
    }

    &.active {
      background: var(--journal-paper, #faf6ed);
      color: var(--journal-ink, #322d29);
      font-weight: 650;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    }

    &:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
  }

  .roam-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 12px;
    border-radius: 8px;
    font-size: 12.5px;
    color: var(--journal-error);
    background: var(--journal-error-wash);
  }

  .retry-inline {
    border: none;
    background: transparent;
    color: inherit;
    font-weight: 650;
    text-decoration: underline;
    cursor: pointer;
  }

  .roam-body {
    display: grid;
    grid-template-columns: minmax(0, 1.4fr) minmax(240px, 1fr);
    gap: 18px;
    align-items: center;
  }

  .roam-main {
    display: flex;
    align-items: center;
    gap: 16px;
    min-width: 0;
  }

  .roam-cover {
    width: 78px;
    height: 78px;
    flex-shrink: 0;
    border-radius: 14px;
    overflow: hidden;
    background: var(--journal-wash-soft);
    border: 1px solid var(--journal-line);
    box-shadow: var(--journal-shadow-sm);
    display: flex;
    align-items: center;
    justify-content: center;

    :global(img) {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  .cover-placeholder {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;

    svg {
      width: 100%;
      height: 100%;
      display: block;
    }
  }

  .roam-now {
    min-width: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .now-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .track-title {
    font-size: 17px;
    font-weight: 700;
    color: var(--journal-ink, #322d29);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }

  .reason-pill {
    display: inline-flex;
    align-items: center;
    font-size: 11.5px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--journal-wash);
    color: var(--journal-accent, #883449);
    white-space: nowrap;
  }

  .track-artist {
    font-size: 13px;
    color: var(--journal-muted, #71645c);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .album-sep {
    margin: 0 5px;
    opacity: 0.55;
  }

  .roam-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
  }

  .ctrl-primary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 7px 16px;
    border-radius: 999px;
    border: none;
    background: var(--journal-accent, #883449);
    color: var(--journal-accent-ink);
    font-size: 13px;
    font-weight: 650;
    cursor: pointer;
    transition: opacity 0.15s ease, transform 0.12s ease;

    :global(svg) {
      width: 14px;
      height: 14px;
    }

    &:hover:not(:disabled) {
      opacity: 0.92;
    }

    &:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
  }

  .ctrl-icon {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    border: 1px solid var(--journal-line, rgba(128, 128, 128, 0.25));
    background: transparent;
    color: var(--journal-ink, #322d29);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;

    :global(svg) {
      width: 15px;
      height: 15px;
    }

    &:hover:not(:disabled) {
      background: var(--journal-wash-soft);
    }

    &.liked {
      color: var(--journal-accent, #883449);
      border-color: color-mix(in srgb, var(--journal-accent) 45%, transparent);
    }

    &.danger:hover:not(:disabled) {
      color: var(--journal-error);
      border-color: color-mix(in srgb, var(--journal-error) 45%, transparent);
      background: var(--journal-error-wash);
    }

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
  }

  .ctrl-ghost {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 6px 12px;
    border-radius: 999px;
    border: 1px solid var(--journal-line, rgba(128, 128, 128, 0.25));
    background: transparent;
    color: var(--journal-ink, #322d29);
    font-size: 12.5px;
    cursor: pointer;
    max-width: 240px;

    span {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    :global(svg) {
      width: 13px;
      height: 13px;
      flex-shrink: 0;
    }

    &:hover:not(:disabled) {
      background: var(--journal-wash-soft);
    }

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }
  }

  .roam-upcoming {
    border-left: 1px solid var(--journal-line, rgba(128, 128, 128, 0.18));
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }

  .upcoming-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11.5px;
    font-weight: 650;
    color: var(--journal-subtle, #8c7f76);
    letter-spacing: 0.04em;
  }

  .replenish-tag {
    color: var(--journal-accent, #883449);
    font-weight: 500;
  }

  .upcoming-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .upcoming-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
  }

  .upcoming-meta {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
    flex: 1;
  }

  .upcoming-name {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--journal-ink, #322d29);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .upcoming-artist {
    font-size: 11.5px;
    color: var(--journal-muted, #71645c);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    flex-shrink: 1;
  }

  .upcoming-reason {
    flex-shrink: 0;
    font-size: 11px;
    color: var(--journal-subtle, #8c7f76);
    background: var(--journal-wash-soft);
    padding: 1px 6px;
    border-radius: 4px;
  }

  .cold-picker {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px dashed var(--journal-line, rgba(128, 128, 128, 0.2));
  }

  .cold-label {
    font-size: 12px;
    color: var(--journal-muted, #71645c);
  }

  .cold-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .tag-chip {
    border: 1px solid var(--journal-line, rgba(128, 128, 128, 0.25));
    background: transparent;
    color: var(--journal-ink, #322d29);
    font-size: 12px;
    padding: 3px 10px;
    border-radius: 999px;
    cursor: pointer;
    transition: all 0.15s ease;

    &:hover {
      border-color: var(--journal-accent, #883449);
    }

    &.selected {
      background: var(--journal-accent, #883449);
      border-color: var(--journal-accent, #883449);
      color: var(--journal-accent-ink);
    }
  }

  @media (max-width: 860px) {
    .roam-body {
      grid-template-columns: 1fr;
    }

    .roam-upcoming {
      border-left: none;
      border-top: 1px solid var(--journal-line, rgba(128, 128, 128, 0.18));
      padding-left: 0;
      padding-top: 12px;
    }
  }
</style>
