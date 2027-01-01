<script lang="ts">
  import { menuLocaltion } from '@/shared/compositions/menuLocaltion.svelte'
  import Portal from '@/components/base/Portal.svelte'
  import { tick } from 'svelte'
  import LyricOptionsPanel from './components/LyricOptionsPanel.svelte'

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
      class="container lyric-menu"
      role="toolbar"
      tabindex="-1"
      inert={!anim}
      ontransitionend={() => {
        if (!visible) render = false
      }}
    >
      <LyricOptionsPanel />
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
  }
</style>
