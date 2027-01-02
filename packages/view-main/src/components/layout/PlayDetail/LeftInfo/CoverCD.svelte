<script lang="ts">
  import Image from '@/components/base/Image.svelte'
  import { musicInfo, playing } from '@/modules/player/reactive.svelte'
  import { loadImageUrl } from '@/modules/player/store/playerActions'
  import { playerState } from '@/modules/player/store/state'

  let pic = $derived($musicInfo.pic)
  let trackKey = $derived(`${$musicInfo.id ?? ''}:${pic ?? ''}`)
  let lastRefreshedKey = ''

  const handleCoverError = () => {
    const active = playerState.playMusicInfo
    if (!active || !pic) return
    const key = `${active.musicInfo.id}:${pic}`
    if (lastRefreshedKey === key) return
    lastRefreshedKey = key
    void loadImageUrl(active, true)
  }
</script>

<div class="turntable" class:is-playing={$playing}>
  <div class="platter-rim">
    <div class="vinyl-disc">
      <div class="vinyl-sheen" aria-hidden="true"></div>
      <div class="center-label">
        {#key trackKey}
          <Image src={pic} onerror={handleCoverError} />
        {/key}
        <span class="spindle" aria-hidden="true"></span>
      </div>
    </div>
  </div>

  <svg class="tonearm" viewBox="0 0 120 180" aria-hidden="true">
    <circle cx="84" cy="24" r="14" fill="var(--journal-surface)" stroke="var(--journal-line-strong)" stroke-width="1.5" />
    <circle cx="84" cy="24" r="5" fill="var(--journal-muted)" />
    <path
      d="M84 24 L82 96 L64 134"
      fill="none"
      stroke="var(--journal-ink)"
      stroke-width="3.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <path
      d="M84 24 L82 96 L64 134"
      fill="none"
      stroke="rgba(255,251,244,0.45)"
      stroke-width="1"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <rect
      x="54"
      y="129"
      width="12"
      height="19"
      rx="2.5"
      transform="rotate(26 60 138)"
      fill="var(--journal-accent)"
    />
  </svg>
</div>

<style lang="less">
  .turntable {
    position: relative;
    flex: none;
    width: 100%;
    max-width: 320px;
    aspect-ratio: 1 / 1;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .platter-rim {
    width: 92%;
    height: 92%;
    padding: 8px;
    border-radius: 50%;
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    box-shadow: var(--journal-shadow-md);
  }

  .vinyl-disc {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    background:
      radial-gradient(circle at 50% 50%, transparent 0 46%, rgba(255, 251, 244, 0.05) 46.5% 47%, transparent 47.5%),
      repeating-radial-gradient(
        circle at 50% 50%,
        #1b1815 0px,
        #1b1815 2px,
        #292420 2.6px,
        #191614 4.2px
      );
    box-shadow: inset 0 0 0 1px rgba(255, 251, 244, 0.08);
    animation: vinyl-spin 26s linear infinite;
    animation-play-state: paused;
  }

  .turntable.is-playing .vinyl-disc {
    animation-play-state: running;
  }

  .vinyl-sheen {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    pointer-events: none;
    background: conic-gradient(
      from 30deg,
      rgba(255, 251, 244, 0) 0deg,
      rgba(255, 251, 244, 0.11) 28deg,
      rgba(255, 251, 244, 0) 64deg,
      rgba(255, 251, 244, 0) 180deg,
      rgba(255, 251, 244, 0.09) 210deg,
      rgba(255, 251, 244, 0) 248deg
    );
  }

  .center-label {
    position: relative;
    width: 56%;
    height: 56%;
    border-radius: 50%;
    overflow: hidden;
    border: 3px solid rgba(250, 246, 237, 0.88);
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
    background-color: var(--journal-surface);

    :global(.pic) {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  .spindle {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    transform: translate(-50%, -50%);
    background: radial-gradient(circle at 35% 35%, var(--journal-paper), var(--journal-line-strong));
    border: 2px solid rgba(50, 45, 41, 0.55);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
  }

  .tonearm {
    position: absolute;
    top: -6px;
    right: -12px;
    width: 36%;
    height: auto;
    pointer-events: none;
    transform-origin: 70% 13.3%;
    transform: rotate(-26deg);
    transition: transform 0.58s cubic-bezier(0.22, 1, 0.36, 1);
    filter: drop-shadow(0 4px 8px rgba(50, 45, 41, 0.18));
  }

  .turntable.is-playing .tonearm {
    transform: rotate(-2deg);
  }

  @keyframes vinyl-spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .vinyl-disc {
      animation: none;
    }
    .tonearm {
      transition: none;
    }
  }
</style>
