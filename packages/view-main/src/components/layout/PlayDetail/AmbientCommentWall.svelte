<script lang="ts">
  import { useSettingValue } from '@/modules/setting/reactive.svelte'

  let { comments }: { comments: AnyListen.Resource.MusicCommentItem[] } = $props()

  const showWall = useSettingValue('playDetail.showAmbientComments')

  const trimQuote = (text: string) => (text.length > 56 ? `${text.slice(0, 56)}…` : text)

  const lanes = $derived.by(() => {
    if (!comments.length) return [] as Array<{ items: AnyListen.Resource.MusicCommentItem[]; reverse: boolean; duration: number }>
    const usable = comments.slice(0, 15)
    const buckets: AnyListen.Resource.MusicCommentItem[][] = [[], [], []]
    usable.forEach((item, idx) => {
      buckets[idx % 3].push(item)
    })
    return buckets
      .filter((b) => b.length > 0)
      .map((b, idx) => {
        // Ensure enough content width per lane so infinite marquee stays continuous
        const repeated = b.length < 3 ? [...b, ...b, ...b] : [...b, ...b]
        return {
          items: repeated,
          reverse: idx === 1,
          duration: 62 + idx * 14,
        }
      })
  })
</script>

{#if showWall.val && lanes.length > 0}
  <div class="ambient-wall" aria-hidden="true">
    {#each lanes as lane, laneIdx (laneIdx)}
      <div class="lane" class:reverse={lane.reverse} style:--lane-duration={`${lane.duration}s`}>
        <div class="track">
          {#each lane.items as item, idx (`a-${laneIdx}-${idx}-${item.id}`)}
            <span class="quote-chip">
              <span class="quote-text">「{trimQuote(item.text)}」</span>
              {#if item.userName}
                <span class="quote-author">—— {item.userName}</span>
              {/if}
            </span>
          {/each}
        </div>
        <div class="track" aria-hidden="true">
          {#each lane.items as item, idx (`b-${laneIdx}-${idx}-${item.id}`)}
            <span class="quote-chip">
              <span class="quote-text">「{trimQuote(item.text)}」</span>
              {#if item.userName}
                <span class="quote-author">—— {item.userName}</span>
              {/if}
            </span>
          {/each}
        </div>
      </div>
    {/each}
    <div class="paper-mask"></div>
  </div>
{/if}

<style lang="less">
  .ambient-wall {
    position: absolute;
    inset: 48px 0 80px;
    z-index: 0;
    pointer-events: none;
    overflow: hidden;
    display: flex;
    flex-flow: column nowrap;
    justify-content: space-around;
    padding: 24px 0;
    user-select: none;
  }

  .lane {
    display: flex;
    width: max-content;
    will-change: transform;
    animation: ambient-drift-left var(--lane-duration, 70s) linear infinite;

    &.reverse {
      animation-name: ambient-drift-right;
    }
  }

  .track {
    display: flex;
    flex-flow: row nowrap;
    align-items: baseline;
    gap: 56px;
    padding-right: 56px;
  }

  .quote-chip {
    display: inline-flex;
    align-items: baseline;
    gap: 10px;
    white-space: nowrap;
    font-family: var(--journal-serif);
    font-size: clamp(16px, 1.8vw, 22px);
    letter-spacing: 0.02em;
    color: var(--journal-ink);
    opacity: 0.085;
  }

  .quote-author {
    font-family: var(--journal-sans);
    font-size: 0.65em;
    color: var(--journal-accent);
    opacity: 0.9;
  }

  .paper-mask {
    position: absolute;
    inset: 0;
    background: radial-gradient(
      ellipse 70% 68% at 50% 50%,
      rgba(250, 246, 237, 0.86) 0%,
      rgba(250, 246, 237, 0.56) 54%,
      rgba(250, 246, 237, 0.06) 100%
    );
  }

  @keyframes ambient-drift-left {
    from {
      transform: translate3d(0, 0, 0);
    }
    to {
      transform: translate3d(-50%, 0, 0);
    }
  }

  @keyframes ambient-drift-right {
    from {
      transform: translate3d(-50%, 0, 0);
    }
    to {
      transform: translate3d(0, 0, 0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .lane {
      animation: none;
    }
  }
</style>
