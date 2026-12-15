<script lang="ts">
  import { location, query } from '@/plugins/routes'
  import { t } from '@/plugins/i18n'
  import type { SourceType } from '../../shared.svelte'
  import { topSongsUrlParamKeyMap } from '../shared.svelte'
  import { getData } from '@/modules/resource/topSongs/date/actions'
  import { replaceRoute } from '@/modules/resource/actions'

  let { source }: { source?: SourceType } = $props()

  let list = $state.raw<AnyListen.Resource.TagItem[]>([])
  let value = $state('')
  let popupVisible = $state(false)
  let domBtn = $state<HTMLButtonElement | null>(null)
  let domPopup = $state<HTMLElement | null>(null)
  let defaultLabel = $derived($t('online.topSongs.dates.default'))

  let dateName = $derived.by(() => {
    if (!value) return defaultLabel
    const date = list.find((item) => item.id == value)
    return date?.name ?? value
  })

  const closePopup = (restoreFocus = false) => {
    if (!popupVisible) return
    popupVisible = false
    if (restoreFocus && domBtn?.isConnected) domBtn.focus()
  }

  const handleToggleDate = (id: string) => {
    replaceRoute($location, { ...$query, [topSongsUrlParamKeyMap.date]: id || undefined, p: undefined })
    closePopup(true)
  }

  const handleShow = (evt: MouseEvent) => {
    evt.stopPropagation()
    popupVisible = !popupVisible
  }

  const handleHide = (evt?: Event) => {
    if (
      evt &&
      (evt.target == domBtn ||
        domBtn?.contains(evt.target as Node) ||
        evt.target == domPopup ||
        domPopup?.contains(evt.target as Node))
    ) {
      return
    }
    closePopup(false)
  }

  const handleDocumentKeydown = (evt: KeyboardEvent) => {
    if (popupVisible && evt.key === 'Escape') {
      evt.preventDefault()
      evt.stopPropagation()
      closePopup(true)
    }
  }

  $effect(() => {
    if (!source) return
    const date = $query[topSongsUrlParamKeyMap.date] || ''
    value = date
  })

  $effect(() => {
    if (!source || !$query.id) {
      list = []
      return
    }
    const sId = source.sId
    const chartId = $query.id
    void getData(source.extensionId, source.id, chartId)
      .then((_dates) => {
        if (source?.sId != sId || $query.id !== chartId) return
        list = _dates
      })
      .catch(() => {
        if (source?.sId != sId || $query.id !== chartId) return
        list = []
      })
  })
</script>

{#if list.length}
  <div class={['date-list', { active: popupVisible }]}>
    <button
      bind:this={domBtn}
      type="button"
      class="label"
      aria-haspopup="dialog"
      aria-expanded={popupVisible}
      onclick={handleShow}
      aria-label={dateName}
    >
      <span>{dateName}</span>
      <span class="icon" aria-hidden="true">
        <svg version="1.1" xmlns="http://www.w3.org/2000/svg" height="100%" viewBox="0 0 451.847 451.847">
          <use xlink:href="#icon-down" />
        </svg>
      </span>
    </button>

    {#if popupVisible}
      <div
        bind:this={domPopup}
        class="popup"
        role="dialog"
        tabindex="-1"
        onclick={(evt) => evt.stopPropagation()}
        onkeydown={(evt) => {
          if (evt.key === 'Escape') {
            evt.preventDefault()
            evt.stopPropagation()
            closePopup(true)
          }
        }}
      >
        <div class="list scroll">
          <ul>
            <li>
              <button type="button" class="date" class:selected={!value} onclick={() => handleToggleDate('')}>
                {defaultLabel}
              </button>
            </li>
            {#each list as date (date.id)}
              <li>
                <button
                  type="button"
                  class="date"
                  class:selected={value == date.id}
                  onclick={() => handleToggleDate(date.id)}
                >
                  {date.name}
                </button>
              </li>
            {/each}
          </ul>
        </div>
      </div>
    {/if}
  </div>
{/if}

<svelte:document onpointerdowncapture={(evt) => handleHide(evt)} onkeydown={handleDocumentKeydown} />

<style lang="less">
  .date-list {
    position: relative;
    font-size: 12.5px;

    &.active .label {
      border-color: var(--journal-accent);
      color: var(--journal-accent);
      .icon svg {
        transform: rotate(180deg);
      }
    }
  }

  .label {
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    padding: 4px 11px;
    font-size: 13px;
    font-weight: 500;
    color: var(--journal-ink);
    cursor: pointer;
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    transition:
      color 0.16s ease,
      border-color 0.16s ease,
      background-color 0.16s ease;

    span {
      .mixin-ellipsis-1();
    }

    .icon {
      display: inline-flex;
      flex: none;
      margin-left: 6px;
      color: var(--journal-muted);

      svg {
        width: 10px;
        height: 10px;
        transition: transform 0.16s ease;
      }
    }

    &:hover {
      background: var(--journal-wash-soft);
      border-color: var(--journal-line-strong);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .popup {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 45;
    width: min(360px, calc(100vw - 32px));
    max-height: 280px;
    display: flex;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-md);
    outline: none;
  }

  .list {
    box-sizing: border-box;
    width: 100%;
    padding: 10px;

    ul {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin: 0;
      padding: 0;
      list-style: none;
    }
  }

  .date {
    min-height: 28px;
    padding: 3px 10px;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-ink);
    cursor: pointer;
    background-color: var(--journal-paper);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    transition:
      background-color 0.14s ease,
      border-color 0.14s ease,
      color 0.14s ease;

    &:hover {
      background-color: var(--journal-wash-soft);
      border-color: var(--journal-line-strong);
    }

    &.selected {
      color: var(--journal-accent);
      font-weight: 600;
      background-color: var(--journal-wash);
      border-color: color-mix(in srgb, var(--journal-accent) 42%, var(--journal-line));
    }
  }
</style>
