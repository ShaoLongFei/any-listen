<script lang="ts">
  import type { Snippet } from 'svelte'

  let {
    children,
    padding = false,
  }: {
    children: Snippet
    padding?: boolean
  } = $props()
</script>

<footer class="player">
  <div class="player-inner" class:padding>
    {@render children()}
  </div>
</footer>

<style lang="less">
  .player {
    position: relative;
    z-index: 3;
    height: 84px;
    flex: none;
    border-top: 2px solid var(--journal-accent);
    background: var(--journal-playbar-glass);
    backdrop-filter: blur(var(--journal-glass-blur));
    color: var(--journal-ink);
    contain: size layout style;

    @media (max-width: 768px) {
      height: calc(118px + env(safe-area-inset-bottom, 0px));
      padding-bottom: env(safe-area-inset-bottom, 0px);
    }
  }

  .player-inner {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    width: 100%;
    height: 100%;
    contain: strict;

    &.padding {
      padding-right: 10px;
    }
  }
</style>
