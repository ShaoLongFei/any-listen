<script lang="ts">
  import { menuLocaltion } from '@/shared/compositions/menuLocaltion.svelte'
  import Portal from '@/components/base/Portal.svelte'
  import { tick } from 'svelte'
  import FontSize from './components/FontSize.svelte'
  import LyricOffset from './components/LyricOffset.svelte'

  let visible = $state(false)
  let location = $state.raw({ x: 0, y: 0 })
  let render = $state(false)
  let anim = $state(false)
  let closeTimer: ReturnType<typeof setTimeout> | null = null

  const onHide = () => {
    visible = false
  }

  $effect(() => {
    if (closeTimer) {
      clearTimeout(closeTimer)
      closeTimer = null
    }
    if (visible) {
      render = true
      void tick().then(() => {
        anim = true
      })
      return
    }
    anim = false
    if (render) {
      closeTimer = setTimeout(() => {
        closeTimer = null
        if (!visible) render = false
      }, 200)
    }
  })

  export const show = (x: number, y: number) => {
    location = { x, y }
    visible = true
  }
</script>

{#if render}
  <Portal to="#root">
    <div
      {@attach menuLocaltion({
        reactives: {
          get visible() {
            return anim
          },
          get location() {
            return location
          },
        },
        onHide,
      })}
      class="container"
      role="toolbar"
      tabindex="-1"
      inert={!anim}
      ontransitionend={() => {
        if (!visible) render = false
      }}
    >
      <FontSize />
      <LyricOffset />
    </div>
  </Portal>
{/if}

<style lang="less">
  .container {
    position: absolute;
    z-index: 90;
    display: flex;
    flex-flow: column nowrap;
    overflow: hidden;
    font-size: 12.5px;
    color: var(--journal-ink);
    outline: none;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-lg);
    opacity: 0;
    transform: scale(0.94);
    transform-origin: 0 0 0;
    transition: 0.14s ease !important;
    transition-property: transform, opacity;

    :global {
      .group {
        display: flex;
        flex-direction: column;
        + .group {
          border-top: 1px solid var(--journal-line);
        }
      }
      .title {
        flex: auto;
        min-width: 130px;
        padding: 9px 12px 6px;
        font-size: 12px;
        font-weight: 600;
        color: var(--journal-muted);
        white-space: nowrap;
      }
      .sub-group {
        display: flex;
        flex-flow: row nowrap;
      }
      .btn {
        box-sizing: border-box;
        display: flex;
        flex: auto;
        align-items: center;
        justify-content: center;
        min-width: 56px;
        height: 34px;
        padding: 0 10px;
        color: var(--journal-ink);
        white-space: nowrap;
        cursor: pointer;
        outline: none;
        background-color: var(--journal-surface);
        border: none;
        transition: background-color 0.14s ease, color 0.14s ease;
        .mixin-ellipsis-1();

        &:hover {
          color: var(--journal-accent);
          background-color: var(--journal-wash-soft);
        }
        &:active {
          background-color: var(--journal-wash);
        }
        &:focus-visible {
          outline: 2px solid var(--journal-focus);
          outline-offset: -2px;
        }
        &[disabled] {
          cursor: default;
          opacity: 0.4;
          &:hover {
            color: var(--journal-ink);
            background: none !important;
          }
        }
      }
      .title-btn {
        flex: none;
        min-width: 44px;
        padding: 0 10px;
        color: var(--journal-muted);

        &[disabled] {
          opacity: 0.35;
        }
      }
    }
  }
</style>
