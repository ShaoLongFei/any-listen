<script lang="ts">
  import useWindowSize from '@/shared/compositions/useWindowSize'
  import Header from './Header/Header.svelte'
  import Main from './Main/Main.svelte'

  const enableResize = Boolean(import.meta.env.VITE_IS_DESKTOP && !import.meta.env.VITE_IS_WINDOWS)
  const resizeHandlers = enableResize ? useWindowSize() : null
</script>

<div class="container">
  <Header />
  <Main />
</div>
{#if resizeHandlers}
  <div
    role="presentation"
    class="resize resize-left"
    onmousedown={(event) => resizeHandlers.handleMouseDown('left', event)}
    ontouchstart={(event) => resizeHandlers.handleTouchDown('left', event)}
  ></div>
  <div
    role="presentation"
    class="resize resize-top"
    onmousedown={(event) => resizeHandlers.handleMouseDown('top', event)}
    ontouchstart={(event) => resizeHandlers.handleTouchDown('top', event)}
  ></div>
  <div
    role="presentation"
    class="resize resize-right"
    onmousedown={(event) => resizeHandlers.handleMouseDown('right', event)}
    ontouchstart={(event) => resizeHandlers.handleTouchDown('right', event)}
  ></div>
  <div
    role="presentation"
    class="resize resize-bottom"
    onmousedown={(event) => resizeHandlers.handleMouseDown('bottom', event)}
    ontouchstart={(event) => resizeHandlers.handleTouchDown('bottom', event)}
  ></div>
  <div
    role="presentation"
    class="resize resize-top-left"
    onmousedown={(event) => resizeHandlers.handleMouseDown('top-left', event)}
    ontouchstart={(event) => resizeHandlers.handleTouchDown('top-left', event)}
  ></div>
  <div
    role="presentation"
    class="resize resize-top-right"
    onmousedown={(event) => resizeHandlers.handleMouseDown('top-right', event)}
    ontouchstart={(event) => resizeHandlers.handleTouchDown('top-right', event)}
  ></div>
  <div
    role="presentation"
    class="resize resize-bottom-left"
    onmousedown={(event) => resizeHandlers.handleMouseDown('bottom-left', event)}
    ontouchstart={(event) => resizeHandlers.handleTouchDown('bottom-left', event)}
  ></div>
  <div
    role="presentation"
    class="resize resize-bottom-right"
    onmousedown={(event) => resizeHandlers.handleMouseDown('bottom-right', event)}
    ontouchstart={(event) => resizeHandlers.handleTouchDown('bottom-right', event)}
  ></div>
{/if}

<style lang="less">
  .container {
    display: flex;
    // flex: auto;
    flex-flow: column nowrap;
    height: 100%;

    &:hover {
      > :global(.header) {
        opacity: 1;
      }
    }

    :global {
      > .header {
        opacity: 0;
        transition: opacity @transition-fast;
      }
    }
  }
</style>
