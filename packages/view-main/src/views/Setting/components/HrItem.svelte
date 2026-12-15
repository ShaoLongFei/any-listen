<script lang="ts">
  import type { Snippet } from 'svelte'

  let {
    name,
    text,
    align = 'left',
    children,
  }: {
    name?: string
    text?: string
    align?: 'left' | 'center' | 'right'
    children?: Snippet
  } = $props()

  const content = $derived(children ? undefined : (text ?? name))
</script>

<div class="hr-item hr-align-{align}">
  <span class="hr-line"></span>
  {#if children}
    <span class="hr-text">
      {@render children()}
    </span>
  {:else if content}
    <span class="hr-text">{content}</span>
  {/if}
  <span class="hr-line"></span>
</div>

<style lang="less">
  .hr-item {
    display: flex;
    gap: 12px;
    align-items: center;
    width: 100%;
    margin: 10px 0 4px;

    .hr-line {
      min-width: 0;
      border-top: 1px solid var(--journal-line-strong);
    }

    .hr-text {
      flex: 0 0 auto;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.04em;
      line-height: 1;
      color: var(--journal-accent);
      white-space: nowrap;
    }

    &.hr-align-left {
      .hr-line:first-child {
        display: none;
      }

      .hr-line:last-child {
        flex: 1;
      }
    }

    &.hr-align-center {
      .hr-line {
        flex: 1;
      }
    }

    &.hr-align-right {
      .hr-line:first-child {
        flex: 1;
      }

      .hr-line:last-child {
        flex: 0;
        width: 16px;
      }
    }
  }
</style>
