<script lang="ts">
  import ControlBtnsDesktop from './ControlBtnsDesktop.svelte'
  import ControlBtnsWeb from './ControlBtnsWeb.svelte'
</script>

<div class="btns">
  {#if import.meta.env.VITE_IS_DESKTOP}
    <ControlBtnsDesktop />
  {/if}
  {#if import.meta.env.VITE_IS_WEB}
    <ControlBtnsWeb />
  {/if}
</div>

<style lang="less">
  .btns {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    padding: 2px 4px;
    gap: 2px;

    :global {
      .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 34px;
        min-height: 32px;
        padding: 0 8px;
        color: var(--journal-ink);
        cursor: pointer;
        outline: none;
        background: transparent;
        border: none;
        border-radius: var(--journal-radius-sm);
        transition:
          background-color 0.14s ease,
          color 0.14s ease;

        &:hover {
          background-color: var(--journal-accent);
          color: var(--journal-accent-ink);
        }

        &:focus-visible {
          outline: 2px solid var(--journal-focus);
          outline-offset: -2px;
        }
      }
    }
  }
</style>
