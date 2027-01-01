<script lang="ts">
  import { onMount } from 'svelte'
  import { showMusicCommentModal } from '@/components/apis/musicCommentModal'
  import {
    buildWallLayout,
    computeWrappedPosition,
    createDwellController,
    DEFAULT_ENTER_DWELL_MS,
    DEFAULT_LEAVE_GRACE_MS,
    findHitCardKey,
    stepWallMotion,
    type AmbientWallMotionState,
    type HitRect,
  } from './ambientWallMotion'

  let {
    comments,
    musicInfo = null,
  }: {
    comments: Koda.Resource.MusicCommentItem[]
    musicInfo?: Koda.Music.MusicInfo | null
  } = $props()

  let wallEl: HTMLElement | null = $state(null)
  let stageWidth = $state(typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280)
  let stageHeight = $state(typeof window !== 'undefined' && window.innerHeight > 140 ? window.innerHeight - 140 : 680)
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

  const FOREGROUND_BLOCKER_SELECTOR =
    '.header, .footer, .sleeve-block, .lyric-options-btn, .skip, .lyric-menu, [role="menu"]'

  /**
   * Returns true only when pointer is over an actual opaque/interactive foreground
   * element (header, footer, album sleeve, buttons, or visible lyric text).
   * Transparent empty areas inside the lyric viewport (.lyric, .lyric-space,
   * blank .line-content margins, faded mask edges) pass through so comment cards
   * visible beneath them remain hoverable without breaking lyric scroll/drag.
   */
  const isBlockedByForeground = (target: EventTarget | null, clientY: number): boolean => {
    if (!(target instanceof Element)) return true
    if (target.closest('.quote-card.is-active')) return false
    if (!target.closest('.play-detail')) return true
    if (target.closest(FOREGROUND_BLOCKER_SELECTOR)) return true

    const lyricLine = target.closest('.line, .extended')
    if (lyricLine) {
      const lyricScroll = target.closest('.lyric')
      if (!lyricScroll) return true
      const rect = lyricScroll.getBoundingClientRect()
      if (rect.height <= 0) return true
      const relY = (clientY - rect.top) / rect.height
      return relY >= 0.12 && relY <= 0.88
    }

    return false
  }

  const hitTestCards = (clientX: number, clientY: number): string | null => {
    if (!wallEl || !layout.slots.length) return null
    const wallRect = wallEl.getBoundingClientRect()
    if (
      clientX < wallRect.left ||
      clientX > wallRect.right ||
      clientY < wallRect.top ||
      clientY > wallRect.bottom
    ) {
      return null
    }
    const rects: HitRect[] = []
    for (const slot of layout.slots) {
      const el = cardElements.get(slot.key)
      if (!el) continue
      const r = el.getBoundingClientRect()
      rects.push({
        key: slot.key,
        left: r.left,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
      })
    }
    return findHitCardKey(rects, clientX, clientY)
  }

  const openFullComments = () => {
    if (!musicInfo) return
    showMusicCommentModal(musicInfo)
  }

  $effect(() => {
    const el = wallEl
    if (!el) return
    const syncSize = (w: number, h: number) => {
      if (w > 0) stageWidth = w
      if (h > 0) stageHeight = h
    }
    const rect = el.getBoundingClientRect()
    syncSize(rect.width, rect.height)
    const resizeObserver = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect
      if (!box) return
      syncSize(box.width, box.height)
    })
    resizeObserver.observe(el)
    return () => {
      resizeObserver.disconnect()
    }
  })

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

    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return
      if (e.buttons !== 0) {
        dwell.clear()
        return
      }
      if (isBlockedByForeground(e.target, e.clientY)) {
        dwell.leaveAll()
        return
      }
      const hitKey = hitTestCards(e.clientX, e.clientY)
      if (hitKey) {
        dwell.enter(hitKey)
      } else {
        dwell.leaveAll()
      }
    }

    const handlePointerDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('.quote-card.is-active')) return
      dwell.clear()
    }

    const handleWheel = () => {
      if (activeKey !== null) {
        dwell.clear()
      }
    }

    const handleLeaveWindow = () => {
      dwell.leaveAll()
    }

    const handleWindowBlur = () => {
      dwell.clear()
    }

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    window.addEventListener('pointerdown', handlePointerDown, { passive: true })
    window.addEventListener('wheel', handleWheel, { passive: true })
    document.addEventListener('mouseleave', handleLeaveWindow)
    window.addEventListener('blur', handleWindowBlur)

    let rafId = 0
    let lastTs = performance.now()
    const tickFrame = (now: number) => {
      rafId = 0
      if (prefersReducedMotion || layout.slots.length === 0) return
      const dtSec = (now - lastTs) / 1000
      lastTs = now
      motionState = stepWallMotion(motionState, dtSec, activeKey !== null)
      paintSlots()
      rafId = requestAnimationFrame(tickFrame)
    }
    const ensureRafRunning = () => {
      if (rafId || prefersReducedMotion || layout.slots.length === 0) return
      lastTs = performance.now()
      rafId = requestAnimationFrame(tickFrame)
    }
    ensureRafRunning()

    const stopMotionCheck = setInterval(() => {
      if (!prefersReducedMotion && layout.slots.length > 0) {
        ensureRafRunning()
      }
    }, 500)

    return () => {
      clearInterval(stopMotionCheck)
      if (rafId) cancelAnimationFrame(rafId)
      mediaQuery.removeEventListener('change', handleMotionChange)
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('wheel', handleWheel)
      document.removeEventListener('mouseleave', handleLeaveWindow)
      window.removeEventListener('blur', handleWindowBlur)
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
    pointer-events: none;
    overflow: hidden;
    user-select: none;
  }

  .quote-card {
    position: absolute;
    left: 0;
    top: 0;
    z-index: 1;
    display: block;
    width: 224px;
    padding: 11px 14px 10px;
    text-align: left;
    pointer-events: none;
    will-change: transform;
    color: var(--journal-ink);
    opacity: 0.56;
    background: color-mix(in srgb, var(--journal-paper) 64%, transparent);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-sm);
    transition:
      opacity 0.28s ease,
      background-color 0.28s ease,
      border-color 0.28s ease,
      box-shadow 0.28s ease;

    &.is-active {
      z-index: 3;
      pointer-events: auto;
      opacity: 1;
      cursor: pointer;
      background: color-mix(in srgb, var(--journal-surface) 96%, transparent);
      border-color: color-mix(in srgb, var(--journal-accent) 44%, transparent);
      box-shadow: var(--journal-shadow-md);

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
    z-index: 1;
    pointer-events: none;
    background:
      linear-gradient(
        to bottom,
        color-mix(in srgb, var(--journal-paper) 72%, transparent) 0%,
        transparent 32px,
        transparent calc(100% - 32px),
        color-mix(in srgb, var(--journal-paper) 72%, transparent) 100%
      ),
      linear-gradient(
        to right,
        color-mix(in srgb, var(--journal-paper) 65%, transparent) 0%,
        transparent 32px,
        transparent calc(100% - 32px),
        color-mix(in srgb, var(--journal-paper) 65%, transparent) 100%
      ),
      radial-gradient(
        ellipse 62% 58% at 52% 50%,
        color-mix(in srgb, var(--journal-paper) 34%, transparent) 0%,
        color-mix(in srgb, var(--journal-paper) 14%, transparent) 55%,
        transparent 100%
      );
    transition: opacity 0.28s ease;

    &.dimmed {
      opacity: 0.2;
    }
  }
</style>
