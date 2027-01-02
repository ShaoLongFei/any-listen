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

<div class="sleeve-stage" class:is-playing={$playing}>
  <div class="peeking-disc" aria-hidden="true">
    <div class="peeking-label">
      {#key trackKey}
        <Image src={pic} />
      {/key}
    </div>
  </div>
  <div class="cover">
    {#key trackKey}
      <Image src={pic} onerror={handleCoverError} />
    {/key}
    <span class="jacket-spine" aria-hidden="true"></span>
  </div>
</div>

<style lang="less">
  .sleeve-stage {
    position: relative;
    flex: none;
    width: 100%;
    max-width: 320px;
    aspect-ratio: 1 / 1;
  }

  .peeking-disc {
    position: absolute;
    inset: 4% 0 4% 4%;
    border-radius: 50%;
    background:
      radial-gradient(circle at 50% 50%, rgba(255, 251, 244, 0.14) 0 13%, transparent 13.5%),
      repeating-radial-gradient(
        circle at 50% 50%,
        #1e1b18 0px,
        #1e1b18 2px,
        #2b2622 2.5px,
        #1c1916 4px
      );
    box-shadow: 0 8px 22px rgba(50, 45, 41, 0.22);
    transform: translateX(6px);
    transition: transform 0.65s cubic-bezier(0.22, 1, 0.36, 1);
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .sleeve-stage.is-playing .peeking-disc {
    transform: translateX(26px);
  }

  .peeking-label {
    width: 38%;
    height: 38%;
    border-radius: 50%;
    overflow: hidden;
    opacity: 0.9;
    border: 2px solid rgba(250, 246, 237, 0.22);

    :global(.pic) {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  .cover {
    position: relative;
    z-index: 1;
    width: 100%;
    height: 100%;
    overflow: hidden;
    contain: strict;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-md);

    :global(.pic) {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  .jacket-spine {
    position: absolute;
    inset: 0 auto 0 0;
    width: 10px;
    pointer-events: none;
    background: linear-gradient(
      to right,
      rgba(255, 255, 255, 0.24) 0%,
      rgba(50, 45, 41, 0.14) 38%,
      rgba(255, 255, 255, 0.08) 70%,
      transparent 100%
    );
  }

  @media (prefers-reduced-motion: reduce) {
    .peeking-disc {
      transition: none;
    }
  }
</style>
