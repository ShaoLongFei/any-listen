<script lang="ts">
  import FontSize from './FontSize.svelte'
  import LyricOffset from './LyricOffset.svelte'

  let { inPopup = false }: { inPopup?: boolean } = $props()
</script>

<div class="lyric-options-panel" class:in-popup={inPopup}>
  <FontSize />
  <LyricOffset />
</div>

<style lang="less">
  .lyric-options-panel {
    display: flex;
    flex-flow: column nowrap;
    font-size: 12.5px;
    color: var(--journal-ink);

    &.in-popup {
      margin: -10px;
      overflow: hidden;
      border-radius: calc(var(--journal-radius-md) - 1px);
    }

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
        background-color: transparent;
        border: none;
        transition:
          background-color 0.14s ease,
          color 0.14s ease;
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
