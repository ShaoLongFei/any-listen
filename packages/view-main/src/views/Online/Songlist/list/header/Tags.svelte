<script lang="ts">
  import { onMount } from 'svelte'
  import { query } from '@/plugins/routes'
  import { t } from '@/plugins/i18n'
  import type { SourceType } from '../../../shared.svelte'
  import { songlistUrlParamKeyMap } from '../../shared.svelte'
  import { getData } from '@/modules/resource/songlist/tag/actions'
  import { appEvent } from '@/modules/app/store/event'
  import { replaceRoute } from '@/modules/resource/actions'

  let { source }: { source?: SourceType } = $props()

  let tags = $state.raw<AnyListen.IPCExtension.SonglistTagResult>({ tags: [], hotTags: [] })
  let list = $state.raw<AnyListen.Resource.TagItem[]>([])
  let value = $state('')
  let popupVisible = $state(false)
  let domBtn = $state<HTMLButtonElement | null>(null)
  let domPopup = $state<HTMLElement | null>(null)
  let popupStyle = $state('width: 560px; max-height: 280px; left: 0px; --arrow-left: 20px; --origin-x: 28px;')
  let defaultLabel = $derived($t('online.songlist.tags.default'))

  let groupedList = $derived.by(() => {
    return tags.hotTags.length ? [{ name: $t('online.songlist.tags.hot'), list: [...tags.hotTags] }, ...tags.tags] : tags.tags
  })

  let tagName = $derived.by(() => {
    if (!value) return defaultLabel
    const tag = list.find((item) => item.id == value)
    return tag?.name ?? value
  })

  const closePopup = (restoreFocus = false) => {
    if (!popupVisible) return
    popupVisible = false
    if (restoreFocus && domBtn?.isConnected) domBtn.focus()
  }

  const handleToggleTag = (id: string) => {
    replaceRoute('/online', { ...$query, [songlistUrlParamKeyMap.tag]: id, p: undefined })
    closePopup(true)
  }

  const handleShow = (evt: MouseEvent) => {
    evt.stopPropagation()
    popupVisible = !popupVisible
    if (popupVisible) setTagPopupStyle()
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

  const setTagPopupStyle = () => {
    window.setTimeout(() => {
      const domView = document.getElementById('view')
      if (!domView) return
      const sidePadding = 12
      const arrowWidth = 8
      const minWidth = 220
      const MAX_WIDTH = 720
      const preferWidth = domView.clientWidth - 120
      const maxWidth = Math.min(MAX_WIDTH, Math.max(minWidth, domView.clientWidth - sidePadding * 2))
      const width = Math.min(Math.max(minWidth, preferWidth), maxWidth)
      const maxHeight = Math.min(420, domView.clientHeight * 0.65)

      if (!domBtn) {
        popupStyle = `width: ${width}px; max-height: ${maxHeight}px; left: 0px; --arrow-left: 20px; --origin-x: 28px;`
        return
      }

      const viewRect = domView.getBoundingClientRect()
      const btnRect = domBtn.getBoundingClientRect()
      const rootRect = domBtn.parentElement?.getBoundingClientRect()
      if (!rootRect) {
        popupStyle = `width: ${width}px; max-height: ${maxHeight}px; left: 0px; --arrow-left: 20px; --origin-x: 28px;`
        return
      }

      const btnCenter = btnRect.left + btnRect.width / 2
      const minLeft = viewRect.left + sidePadding - rootRect.left
      const maxLeft = viewRect.right - sidePadding - width - rootRect.left
      const rawLeft = btnCenter - rootRect.left - width / 2
      const left = Math.min(Math.max(rawLeft, minLeft), maxLeft)
      const minArrowLeft = 12
      const maxArrowLeft = Math.max(minArrowLeft, width - 12 - arrowWidth * 2)
      const rawArrowLeft = btnCenter - (rootRect.left + left) - arrowWidth
      const arrowLeft = Math.min(Math.max(rawArrowLeft, minArrowLeft), maxArrowLeft)
      const originX = arrowLeft + arrowWidth

      popupStyle = `width: ${width}px; max-height: ${maxHeight}px; left: ${left}px; --arrow-left: ${arrowLeft}px; --origin-x: ${originX}px;`
    }, 20)
  }

  let listSourceId = ''

  $effect(() => {
    if (!source) return
    const sId = source.sId
    void getData(source.extensionId, source.id)
      .then((_tags) => {
        if (source?.sId != sId) return
        tags = _tags
        list = [...tags.hotTags, ...tags.tags.map((t) => t.list).flat()]
        listSourceId = sId
      })
      .catch(() => {
        // The catalog remains usable with the default filter when optional metadata is unavailable.
      })
  })
  $effect(() => {
    if (!source) return
    const tag = $query[songlistUrlParamKeyMap.tag] || ''
    value = tag
    if (!list.length || tag == '' || listSourceId != source.sId || (tag && list.some((s) => s.id == tag))) return
    replaceRoute('/online', { ...$query, [songlistUrlParamKeyMap.tag]: list[0].id })
  })

  onMount(() => {
    setTagPopupStyle()
    const unsub = appEvent.on('fullscreen', setTagPopupStyle)
    return () => {
      unsub()
    }
  })
</script>

<div class={['tag-list', { active: popupVisible }]}>
  <button
    bind:this={domBtn}
    type="button"
    class="label"
    aria-haspopup="dialog"
    aria-expanded={popupVisible}
    onclick={handleShow}
    aria-label={tagName}
  >
    <span>{tagName}</span>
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
      style={popupStyle}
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
        <button type="button" class="tag" class:selected={!value} onclick={() => handleToggleTag('')}>
          {defaultLabel}
        </button>
        {#each groupedList as tagInfo (tagInfo.name)}
          {#if tagInfo.list.length}
            <dl>
              <dt class="type">{tagInfo.name}</dt>
              {#each tagInfo.list as tag (tag.id)}
                <dd>
                  <button
                    type="button"
                    class="tag"
                    class:selected={value == tag.id}
                    onclick={() => handleToggleTag(tag.id)}
                  >
                    {tag.name}
                  </button>
                </dd>
              {/each}
            </dl>
          {/if}
        {/each}
      </div>
    </div>
  {/if}
</div>

<svelte:document onpointerdowncapture={(evt) => handleHide(evt)} onkeydown={handleDocumentKeydown} />
<svelte:window onresize={setTagPopupStyle} />

<style lang="less">
  .tag-list {
    position: relative;
    font-size: 12.5px;

    &.active {
      .label {
        border-color: var(--journal-accent);
        color: var(--journal-accent);
        .icon svg {
          transform: rotate(180deg);
        }
      }
    }
  }

  .label {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    max-width: 160px;
    min-height: 28px;
    padding: 3px 10px;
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
      min-width: 0;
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
        transform: rotate(0);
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
    top: calc(100% + 8px);
    left: 0;
    z-index: 45;
    display: flex;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-md);
    outline: none;

    &::before,
    &::after {
      position: absolute;
      left: var(--arrow-left);
      width: 0;
      height: 0;
      content: ' ';
      pointer-events: none;
    }

    &::before {
      top: -8px;
      border-right: 8px solid transparent;
      border-bottom: 8px solid var(--journal-line);
      border-left: 8px solid transparent;
    }

    &::after {
      top: -7px;
      border-right: 8px solid transparent;
      border-bottom: 8px solid var(--journal-surface);
      border-left: 8px solid transparent;
    }
  }

  .list {
    box-sizing: border-box;
    width: 100%;
    padding: 12px 14px;
  }

  dl {
    margin: 0;
  }

  dd {
    display: inline;
    margin: 0;
  }

  .type {
    padding-top: 10px;
    padding-bottom: 4px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--journal-muted);
  }

  .tag {
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    padding: 3px 10px;
    margin: 3px;
    font-size: 12.5px;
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

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }
</style>
