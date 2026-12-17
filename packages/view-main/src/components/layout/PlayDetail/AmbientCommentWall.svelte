<script lang="ts">
  import { onMount } from 'svelte'
  import { showMusicCommentModal } from '@/components/apis/musicCommentModal'
  import {
    buildWallLayout,
    computeWrappedPosition,
    createDwellController,
    DEFAULT_ENTER_DWELL_MS,
    DEFAULT_LEAVE_GRACE_MS,
    stepWallMotion,
    type AmbientWallMotionState,
  } from './ambientWallMotion'

  let {
    comments,
    musicInfo = null,
  }: {
    comments: AnyListen.Resource.MusicCommentItem[]
    musicInfo?: AnyListen.Music.MusicInfo | null
  } = $props()

  let wallEl: HTMLElement | null = $state(null)
  let stageWidth = $state(1280)
  let stageHeight = $state(680)
  let activeKey = $state<string | null>(null)
  let prefersReducedMotion = $state(false)

  const cardElements = new Map<string, HTMLElement>()
  let motionState: AmbientWallMotionState = {
    offsetX: 0,
    offsetY: 0,
    speedFactor: 1,
  }

  const layout = $derived(buildWallLayout(comments, stageWidth, stageHeight))

  const trimQuote = (text: string) => (text.length > 84 ? `${text.slice(0, 84)}…` : text)

  const formatLikes = (count?: number) => {
    if (!count || count <= 0) return ''
    if (count >= 10000) return `${(count / 10000).toFixed(1)}w`
    return String(count)
  }

  const paintSlots = () => {
    if (!layout.slots.length || layout.fieldW <= 0 || layout.fieldH <= 0) return
    for (const slot of layout.slots) {
      const el = cardElements.get(slot.key)
      if (!el) continue
      const { x, y } = computeWrappedPosition(
        slot,
        motionState.offsetX,
        motionState.offsetY,
        layout.fieldW,
        layout.fieldH,
        layout.padX,
        layout.padY
      )
      el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`
    }
  }

  const bindCard = (node: HTMLElement, key: string) => {
    let currentKey = key
    cardElements.set(currentKey, node)
    const slot = layout.slots.find((s) => s.key === currentKey)
    if (slot && layout.fieldW > 0 && layout.fieldH > 0) {
      const { x, y } = computeWrappedPosition(
        slot,
        motionState.offsetX,
        motionState.offsetY,
        layout.fieldW,
        layout.fieldH,
        layout.padX,
        layout.padY
      )
      node.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`
    }
    return {
      update(nextKey: string) {
        if (nextKey === currentKey) return
        if (cardElements.get(currentKey) === node) cardElements.delete(currentKey)
        currentKey = nextKey
        cardElements.set(currentKey, node)
      },
      destroy() {
        if (cardElements.get(currentKey) === node) cardElements.delete(currentKey)
      },
    }
  }

  const dwell = createDwellController({
    enterDelayMs: DEFAULT_ENTER_DWELL_MS,
    leaveDelayMs: DEFAULT_LEAVE_GRACE_MS,
    onChange(nextKey) {
      activeKey = nextKey
    },
  })

  const openFullComments = () => {
    if (!musicInfo) return
    showMusicCommentModal(musicInfo)
  }

  $effect(() => {
    // Repaint immediately whenever comment set or container dimensions change
    void layout.slots
    paintSlots()
  })

  onMount(() => {
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    prefersReducedMotion = mediaQuery.matches
    const handleMotionChange = (e: MediaQueryListEvent) => {
      prefersReducedMotion = e.matches
    }
    mediaQuery.addEventListener('change', handleMotionChange)

    let resizeObserver: ResizeObserver | null = null
    if (wallEl) {
      const rect = wallEl.getBoundingClientRect()
      if (rect.width > 0) stageWidth = rect.width
      if (rect.height > 0) stageHeight = rect.height
      resizeObserver = new ResizeObserver((entries) => {
        const box = entries[0]?.contentRect
        if (!box) return
        if (box.width > 0) stageWidth = box.width
        if (box.height > 0) stageHeight = box.height
      })
      resizeObserver.observe(wallEl)
    }

    let rafId = 0
    let lastTs = performance.now()
    const tickFrame = (now: number) => {
      const dtSec = (now - lastTs) / 1000
      lastTs = now
      if (!prefersReducedMotion && layout.slots.length > 0) {
        motionState = stepWallMotion(motionState, dtSec, activeKey !== null)
        paintSlots()
      }
      rafId = requestAnimationFrame(tickFrame)
    }
    rafId = requestAnimationFrame(tickFrame)

    return () => {
      cancelAnimationFrame(rafId)
      resizeObserver?.disconnect()
      mediaQuery.removeEventListener('change', handleMotionChange)
      dwell.destroy()
      cardElements.clear()
    }
  })
</script>

{#if layout.slots.length > 0}
  <div class="ambient-wall" class:has-active={activeKey !== null} bind:this={wallEl}>
    {#each layout.slots as slot (slot.key)}
      {@const isActive = activeKey === slot.key}
      <button
        type="button"
        tabindex="-1"
        class="quote-card"
        class:is-active={isActive}
        use:bindCard={slot.key}
        onpointerenter={() => dwell.enter(slot.key)}
        onpointerleave={() => dwell.leave(slot.key)}
        onclick={() => {
          if (isActive) openFullComments()
        }}
      >
        <span class="quote-text">「{trimQuote(slot.comment.text)}」</span>
        {#if slot.comment.userName || slot.comment.likedCount}
          <span class="quote-meta">
            {#if slot.comment.userName}
              <span class="quote-author">—— {slot.comment.userName}</span>
            {/if}
            {#if slot.comment.likedCount}
              <span class="quote-likes">♥ {formatLikes(slot.comment.likedCount)}</span>
            {/if}
          </span>
        {/if}
      </button>
    {/each}
    <div class="paper-mask" class:dimmed={activeKey !== null} aria-hidden="true"></div>
  </div>
{/if}

<style lang="less">
  .ambient-wall {
    position: absolute;
    inset: 48px 0 92px;
    z-index: 1;
    pointer-events: none;
    overflow: hidden;
    user-select: none;

    &.has-active {
      z-index: 3;
    }
  }

  .quote-card {
    position: absolute;
    left: 0;
    top: 0;
    display: block;
    width: 224px;
    padding: 11px 14px 10px;
    text-align: left;
    pointer-events: auto;
    will-change: transform;
    color: var(--journal-ink);
    opacity: 0.56;
    background: rgba(250, 246, 237, 0.54);
    border: 1px solid rgba(50, 45, 41, 0.12);
    border-radius: var(--journal-radius-md);
    box-shadow: 0 2px 10px rgba(50, 45, 41, 0.04);
    transition:
      opacity 0.28s ease,
      background-color 0.28s ease,
      border-color 0.28s ease,
      box-shadow 0.28s ease;

    &.is-active {
      z-index: 2;
      opacity: 1;
      cursor: pointer;
      background: rgba(250, 246, 237, 0.97);
      border-color: rgba(136, 52, 73, 0.36);
      box-shadow:
        0 12px 30px rgba(50, 45, 41, 0.14),
        0 2px 6px rgba(50, 45, 41, 0.08);

      .quote-text {
        -webkit-line-clamp: 8;
        line-clamp: 8;
      }

      .quote-author {
        opacity: 1;
      }
    }
  }

  .ambient-wall.has-active .quote-card:not(.is-active) {
    opacity: 0.3;
  }

  .quote-text {
    margin: 0;
    font-family: var(--journal-serif);
    font-size: 14.5px;
    line-height: 1.65;
    letter-spacing: 0.015em;
    color: var(--journal-ink);
    white-space: normal;
    word-break: break-word;
    display: -webkit-box;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .quote-meta {
    margin-top: 7px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .quote-author {
    min-width: 0;
    font-family: var(--journal-sans);
    font-size: 11.5px;
    color: var(--journal-accent);
    opacity: 0.88;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .quote-likes {
    flex-shrink: 0;
    font-family: var(--journal-sans);
    font-size: 11px;
    color: var(--journal-muted);
    opacity: 0.85;
  }

  .paper-mask {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background:
      linear-gradient(to bottom, rgba(250, 246, 237, 0.72) 0%, rgba(250, 246, 237, 0) 32px, rgba(250, 246, 237, 0) calc(100% - 32px), rgba(250, 246, 237, 0.72) 100%),
      linear-gradient(to right, rgba(250, 246, 237, 0.65) 0%, rgba(250, 246, 237, 0) 32px, rgba(250, 246, 237, 0) calc(100% - 32px), rgba(250, 246, 237, 0.65) 100%),
      radial-gradient(
        ellipse 62% 58% at 52% 50%,
        rgba(250, 246, 237, 0.34) 0%,
        rgba(250, 246, 237, 0.14) 55%,
        rgba(250, 246, 237, 0) 100%
      );
    transition: opacity 0.28s ease;

    &.dimmed {
      opacity: 0.2;
    }
  }
</style>
