<script lang="ts">
  import { fade } from 'svelte/transition'
  import { t } from '@/plugins/i18n'
  import { showMusicCommentModal } from '@/components/apis/musicCommentModal'
  import { playerState } from '@/modules/player/store/state'

  let {
    comments,
    musicInfo,
  }: {
    comments: Koda.Resource.MusicCommentItem[]
    musicInfo: Koda.Music.MusicInfo | null
  } = $props()

  const featured = $derived(comments.slice(0, 8))
  let activeIndex = $state(0)
  let paused = $state(false)

  $effect(() => {
    void musicInfo?.id
    activeIndex = 0
  })

  $effect(() => {
    if (featured.length <= 1 || paused) return
    const timer = setInterval(() => {
      activeIndex = (activeIndex + 1) % featured.length
    }, 8000)
    return () => clearInterval(timer)
  })

  const current = $derived(featured[activeIndex] ?? null)

  const openFullComments = () => {
    if (!musicInfo) return
    void showMusicCommentModal(musicInfo, () => playerState.playMusicInfo?.musicInfo ?? null)
  }

  const formatLikes = (count?: number) => {
    if (!count) return ''
    if (count >= 10000) return `${(count / 10000).toFixed(1)}w`
    return String(count)
  }
</script>

{#if current}
  <section
    class="featured-comments"
    aria-label={$t('play_detail.featured_comments')}
    onmouseenter={() => { paused = true }}
    onmouseleave={() => { paused = false }}
  >
    <div class="card-head">
      <span class="kicker">{$t('play_detail.featured_comments')}</span>
      <div class="head-right">
        {#if featured.length > 1}
          <div class="dots" role="tablist" aria-label={$t('play_detail.featured_comments')}>
            {#each featured as _, idx (idx)}
              <button
                type="button"
                class="dot"
                class:active={idx === activeIndex}
                aria-label={`${idx + 1} / ${featured.length}`}
                onclick={(e) => {
                  e.stopPropagation()
                  activeIndex = idx
                }}
              ></button>
            {/each}
          </div>
        {/if}
        <button type="button" class="all-btn" onclick={openFullComments}>
          {$t('play_detail.view_all_comments')} →
        </button>
      </div>
    </div>

    <button type="button" class="quote-body" onclick={openFullComments}>
      {#key `${musicInfo?.id}-${current.id}`}
        <div class="quote-slide" in:fade={{ duration: 280 }}>
          <p class="quote-text">“{current.text}”</p>
          <div class="quote-foot">
            <span class="author">— {current.userName || $t('play_detail.anonymous_listener')}</span>
            {#if current.likedCount}
              <span class="likes">♥ {formatLikes(current.likedCount)}</span>
            {/if}
          </div>
        </div>
      {/key}
    </button>
  </section>
{/if}

<style lang="less">
  .featured-comments {
    width: 100%;
    padding: 12px 14px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    display: flex;
    flex-flow: column nowrap;
    gap: 8px;
    transition: border-color 0.18s ease;

    &:hover {
      border-color: color-mix(in srgb, var(--journal-accent) 35%, transparent);
    }
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .kicker {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    color: var(--journal-accent);
  }

  .head-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .dots {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .dot {
    width: 5px;
    height: 5px;
    padding: 0;
    border: none;
    border-radius: 999px;
    background-color: var(--journal-line);
    cursor: pointer;
    transition: background-color 0.2s ease, width 0.2s ease;

    &.active {
      width: 12px;
      background-color: var(--journal-accent);
    }
  }

  .all-btn {
    padding: 0;
    border: none;
    background: transparent;
    font-size: 11px;
    color: var(--journal-muted);
    cursor: pointer;

    &:hover {
      color: var(--journal-accent);
    }
  }

  .quote-body {
    width: 100%;
    padding: 0;
    border: none;
    background: transparent;
    text-align: left;
    cursor: pointer;
    color: inherit;
    font: inherit;
  }

  .quote-slide {
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
  }

  .quote-text {
    margin: 0;
    font-family: var(--journal-serif);
    font-size: 13px;
    line-height: 1.55;
    color: var(--journal-ink);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .quote-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    color: var(--journal-muted);
    font-variant-numeric: tabular-nums;
  }

  .author {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .likes {
    flex: none;
    color: var(--journal-accent);
    opacity: 0.85;
  }

  @media (max-width: 720px) {
    .featured-comments {
      padding: 8px 10px;
      gap: 4px;
    }

    .dots {
      display: none;
    }

    .quote-text {
      -webkit-line-clamp: 1;
      font-size: 12px;
    }
  }
</style>
