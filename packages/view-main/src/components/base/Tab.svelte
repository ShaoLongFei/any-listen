<script lang="ts" generics="T, K extends keyof T = keyof T">
  import { link } from '@/plugins/routes'
  import SvgIcon from './SvgIcon.svelte'

  let {
    list,
    tagname = 'button',
    align = 'left',
    disabled,
    itemkey,
    itemlabel,
    itemicon,
    min,
    value = $bindable(),
    onchange,
    href,
  }: {
    list: readonly T[]
    tagname?: 'a' | 'button'
    align?: 'left' | 'center' | 'right'
    min?: boolean
    disabled?: boolean
    itemkey: K
    itemlabel: keyof T
    itemicon?: keyof T
    value?: T[keyof T]
    href?: keyof T
    onchange?: (val: T) => void
  } = $props()

  const handleToggle = (item: T) => {
    if (item[itemkey] == value) return
    value = item[itemkey]
    onchange?.(item)
  }
</script>

<div class={['list', align]} class:disabled class:min role="tablist">
  {#if tagname == 'a' && href}
    {#each list as item (item[itemkey])}
      <a
        href={item[href] as string}
        class="list-item link"
        class:active={value == item[itemkey]}
        tabindex="0"
        role="tab"
        {@attach link()}
        aria-label={item[itemlabel] as string}
        data-ignore-tip
        aria-selected={value == item[itemkey]}
        onclick={() => {
          handleToggle(item)
        }}
      >
        <span class="label">
          {#if itemicon}
            <SvgIcon name={item[itemicon] as string} />
          {/if}
          {item[itemlabel]}
        </span>
      </a>
    {/each}
  {:else}
    {#each list as item (item[itemkey])}
      <button
        type="button"
        class="list-item"
        class:active={value == item[itemkey]}
        tabindex="0"
        role="tab"
        aria-label={item[itemlabel] as string}
        data-ignore-tip
        aria-selected={value == item[itemkey]}
        onclick={() => {
          handleToggle(item)
        }}
      >
        <span class="label">
          {#if itemicon}
            <SvgIcon name={item[itemicon] as string} />
          {/if}
          {item[itemlabel]}
        </span>
      </button>
    {/each}
  {/if}
</div>

<style lang="less">
  .list {
    display: flex;
    flex-flow: row nowrap;
    gap: 20px;
    min-width: 0;
    max-width: 100%;
    font-size: 13.5px;
    overflow-x: auto;
    scrollbar-width: none;
    &::-webkit-scrollbar {
      display: none;
    }

    &:global(.left) {
      justify-content: flex-start;
    }
    &:global(.center) {
      justify-content: center;
    }
    &:global(.right) {
      justify-content: flex-end;
    }

    &.min {
      gap: 14px;
      font-size: 13px;
    }
    &.disabled {
      pointer-events: none;
      opacity: 0.48;
    }
  }

  .list-item {
    display: block;
    flex: none;
    padding: 0;
    color: var(--journal-muted);
    font-weight: 500;
    cursor: pointer;
    background-color: transparent;
    border: none;
    white-space: nowrap;
    transition: color 0.16s ease;

    &.link {
      text-decoration: none;
    }

    &:hover {
      color: var(--journal-ink);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -2px;
      border-radius: var(--journal-radius-sm);
    }

    &.active {
      color: var(--journal-accent);
      font-weight: 600;
      cursor: default;

      > .label::after {
        opacity: 1;
        transform: translateY(0);
      }
    }
  }

  .label {
    position: relative;
    display: flex;
    flex-flow: row nowrap;
    gap: 6px;
    align-items: center;
    padding: 8px 2px 10px;

    &::after {
      .mixin-after();

      bottom: 0;
      left: 0;
      width: 100%;
      height: 2px;
      background-color: var(--journal-accent);
      border-radius: 2px;
      opacity: 0;
      transform: translateY(-2px);
      transition: transform 0.16s ease, opacity 0.16s ease;
    }
  }
</style>
