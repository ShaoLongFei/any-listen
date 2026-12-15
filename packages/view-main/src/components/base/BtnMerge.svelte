<script lang="ts">
  import type { Snippet } from 'svelte'
  let { children }: { children: Snippet } = $props()
</script>

<div class="btn-merge">
  {@render children()}
</div>

<style lang="less">
  .btn-merge {
    display: inline-flex;
    flex-flow: row nowrap;

    > :global(*) {
      border-radius: 0 !important;
      &:not(:first-child) {
        margin-left: -1px;
      }
      &:first-child {
        border-top-left-radius: var(--journal-radius-sm) !important;
        border-bottom-left-radius: var(--journal-radius-sm) !important;
      }
      &:last-child {
        border-top-right-radius: var(--journal-radius-sm) !important;
        border-bottom-right-radius: var(--journal-radius-sm) !important;
      }
      &:hover,
      &:focus-visible {
        z-index: 1;
      }
    }
  }
</style>
