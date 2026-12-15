<script lang="ts">
  import { tick } from 'svelte'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { highlightCode } from '@/shared/highlight'
  import '@/assets/styles/highlight.less'
  /* eslint svelte/no-at-html-tags: "off" */

  let {
    log,
    isBottom = $bindable(),
  }: {
    log: string
    isBottom: boolean
  } = $props()

  let domLogContent = $state<HTMLElement | null>(null)
  let highlightLog = $derived(highlightCode(log, 'log'))

  export const toBottom = (isAnimation = true) => {
    void tick().then(() => {
      isBottom ||= true
      if (domLogContent) {
        domLogContent.scrollTo({
          top: domLogContent.scrollHeight,
          behavior: isAnimation ? 'smooth' : 'auto',
        })
      }
    })
  }
</script>

<div class="log-main">
  <div
    class="log-content"
    {@attach verticalScrollbar({ offset: '2px' })}
    bind:this={domLogContent}
    onscroll={(event) => {
      const target = event.target as HTMLElement
      if (target.scrollHeight - target.scrollTop - target.clientHeight <= 4) {
        isBottom ||= true
      } else {
        isBottom &&= false
      }
    }}
  >
    <pre class="code select">{@html highlightLog}</pre>
  </div>
</div>

<style lang="less">
  .log-main {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .log-content {
    flex: 1 1 auto;
    min-width: 0;

    pre {
      margin: 0;
      padding: 12px 14px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
      line-height: 1.6;
      color: var(--journal-ink);
      overflow-wrap: anywhere;
      word-break: break-word;
      white-space: pre-wrap;
      user-select: text;
    }
  }
</style>
