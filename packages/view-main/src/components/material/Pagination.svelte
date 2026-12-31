<script lang="ts">
  import { t } from '@/plugins/i18n'
  let {
    count = 0,
    limit = 10,
    page = 1,
    btnlength = 7,
    onclick,
  }: {
    count?: number
    limit?: number
    page?: number
    btnlength?: number
    onclick: (page: number) => void
  } = $props()

  const maxPage = $derived(Math.ceil(count / limit) || 1)
  const pageEvg = $derived(Math.floor(btnlength / 2))
  const pages = $derived.by(() => {
    if (maxPage <= btnlength) return Array.from({ length: maxPage }, (_, i) => i + 1)
    let start = page - pageEvg > 1 ? (maxPage - page < pageEvg + 1 ? maxPage - (btnlength - 1) : page - pageEvg) : 1
    return Array.from({ length: btnlength }, (_, i) => start + i)
  })
</script>

{#if maxPage > 1}
  <nav class="pagination" aria-label={$t('pagination__label')}>
    <ul>
      {#if page == 1}
        <li class="disabled">
          <span aria-disabled="true">
            <svg version="1.1" xmlns="http://www.w3.org/2000/svg" height="100%" viewBox="0 0 451.846 451.847">
              <use xlink:href="#icon-left" />
            </svg>
          </span>
        </li>
      {:else}
        <li>
          <button
            type="button"
            aria-label={$t('pagination__prev')}
            onclick={() => {
              onclick(page - 1)
            }}
          >
            <svg version="1.1" xmlns="http://www.w3.org/2000/svg" height="100%" viewBox="0 0 451.846 451.847">
              <use xlink:href="#icon-left" />
            </svg>
          </button>
        </li>
      {/if}
      {#if maxPage > btnlength && page > pageEvg + 1}
        <li class="first">
          <button
            type="button"
            aria-label={$t('pagination__page', { num: 1 })}
            onclick={() => {
              onclick(1)
            }}
          >
            <svg version="1.1" xmlns="http://www.w3.org/2000/svg" height="100%" viewBox="0 0 451.846 451.847">
              <use xlink:href="#icon-first" />
            </svg>
          </button>
        </li>
      {/if}
      {#each pages as p (p)}
        <li class:active={p == page}>
          {#if page == p}
            <span aria-current="page">{page}</span>
          {:else}
            <button
              type="button"
              aria-label={$t('pagination__page', { num: p })}
              onclick={() => {
                onclick(p)
              }}
            >
              {p}
            </button>
          {/if}
        </li>
      {/each}
      {#if maxPage > btnlength && maxPage - page > pageEvg}
        <li class="last">
          <button
            type="button"
            aria-label={$t('pagination__page', { num: maxPage })}
            onclick={() => {
              onclick(maxPage)
            }}
          >
            <svg version="1.1" xmlns="http://www.w3.org/2000/svg" height="100%" viewBox="0 0 451.846 451.847">
              <use xlink:href="#icon-last" />
            </svg>
          </button>
        </li>
      {/if}
      {#if page == maxPage}
        <li class="disabled">
          <span aria-disabled="true">
            <svg version="1.1" xmlns="http://www.w3.org/2000/svg" height="100%" viewBox="0 0 451.846 451.847">
              <use xlink:href="#icon-right" />
            </svg>
          </span>
        </li>
      {:else}
        <li>
          <button
            type="button"
            aria-label={$t('pagination__next')}
            onclick={() => {
              onclick(page + 1)
            }}
          >
            <svg version="1.1" xmlns="http://www.w3.org/2000/svg" height="100%" viewBox="0 0 451.846 451.847">
              <use xlink:href="#icon-right" />
            </svg>
          </button>
        </li>
      {/if}
    </ul>
  </nav>
{/if}

<style lang="less">
  .pagination {
    display: inline-block;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    font-variant-numeric: tabular-nums;

    ul {
      display: flex;
      flex-flow: row nowrap;

      li {
        display: flex;
        line-height: 1.2;

        + li {
          border-left: 1px solid var(--journal-line);
        }

        svg {
          width: 11px;
          height: 11px;
        }

        span,
        button {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          min-width: 34px;
          height: 34px;
          padding: 0 10px;
          font-size: 13px;
          line-height: 1;
          color: var(--journal-ink);
        }

        &.active {
          span {
            font-weight: 600;
            color: var(--journal-accent-ink);
            background-color: var(--journal-accent);
          }
        }

        button {
          cursor: pointer;
          background-color: transparent;
          border: none;
          transition:
            background-color 0.16s ease,
            color 0.16s ease;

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
            z-index: 1;
          }
        }

        &.disabled {
          span {
            color: var(--journal-muted);
            opacity: 0.38;
            cursor: not-allowed;
          }
        }

        &:first-child {
          span,
          button {
            border-top-left-radius: calc(var(--journal-radius-sm) - 1px);
            border-bottom-left-radius: calc(var(--journal-radius-sm) - 1px);
          }
        }

        &:last-child {
          span,
          button {
            border-top-right-radius: calc(var(--journal-radius-sm) - 1px);
            border-bottom-right-radius: calc(var(--journal-radius-sm) - 1px);
          }
        }
      }
    }
  }

  @media (forced-colors: active) {
    .pagination {
      border: 1px solid ButtonText;
      li.active span {
        background-color: Highlight;
        color: HighlightText;
      }
    }
  }
</style>
