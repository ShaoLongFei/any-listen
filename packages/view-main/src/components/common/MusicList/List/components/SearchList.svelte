<script lang="ts">
  import Portal from '@/components/base/Portal.svelte'
  import { keyboardEvent } from '@/modules/hotkey/keyboard'
  import { settingState } from '@/modules/setting/store/state'
  import { debounce } from '@/shared'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { clipboardReadText } from '@/shared/ipc/app'
  import { t } from '@/plugins/i18n'
  import { workers } from '@/worker'
  import { buildMusicName, buildSourceLabel } from '@any-listen/common/tools'
  import { onMount, tick } from 'svelte'
  import { fly } from 'svelte/transition'
  let {
    list,
    visible = $bindable(),
    onselect,
  }: {
    list: AnyListen.Music.MusicInfo[]
    visible: boolean
    onselect: (idx: number, isPlay: boolean) => void
  } = $props()
  let text = $state('')
  let resultList = $state<AnyListen.Music.MusicInfo[]>([])
  let selectIndex = $state(-1)
  let domContainer = $state<HTMLElement | null>(null)
  let domInput = $state<HTMLInputElement | null>(null)
  let domList = $state<HTMLElement | null>(null)
  let height = $state(0)
  let maxHeight = $state(0)
  let listStyle = $derived(`height: ${height}px; max-height: ${maxHeight}px;`)

  let prevForce: HTMLElement | null
  const setList = (list: AnyListen.Music.MusicInfo[]) => {
    resultList = list
    if (selectIndex > -1) selectIndex = -1
    if (list.length) {
      void tick().then(() => {
        const listHeight = domList!.scrollHeight
        height = listHeight
      })
    } else {
      height = 0
    }
  }
  const handleDelaySearch = debounce(async () => {
    let val = text.trim()
    setList(val.length ? await workers.main.searchListMusic(list, val) : [])
  })
  const handleScrollList = () => {
    if (selectIndex < 0) return
    let dom = domList!.children[selectIndex] as HTMLElement
    let offsetTop = dom.offsetTop
    let scrollTop = domList!.scrollTop
    let top
    if (offsetTop < scrollTop) {
      top = offsetTop
    } else if (offsetTop + dom.clientHeight > domList!.clientHeight + scrollTop) {
      top = offsetTop + dom.clientHeight - domList!.clientHeight
    } else return
    domList!.scrollTo({
      left: 0,
      top,
      behavior: 'smooth',
    })
  }
  const handleContextMenu = async () => {
    let str = await clipboardReadText()
    str = str.trim()
    str = str.replace(/\t|\r\n|\n|\r/g, ' ')
    str = str.replace(/\s+/g, ' ')
    const inputText = domInput!.value
    // if (domInput.selectionStart == domInput.selectionEnd) {
    const value =
      inputText.substring(0, domInput!.selectionStart ?? 0) +
      str +
      inputText.substring(domInput!.selectionEnd ?? 0, inputText.length)
    // event.target.value = value
    text = value
    // } else {
    //   clipboardWriteText(text.substring(domInput.selectionStart, domInput.selectionEnd))
    // }
  }
  const handleListClick = (index: number, isPlay: boolean) => {
    if (index < 0) return
    const id = resultList[index].id
    const idx = list.findIndex((m) => m.id == id)
    onselect(idx, isPlay)
    handleHide()
  }
  const handleHide = () => {
    visible = false
    text = ''
    resultList = []
  }
  const handleResize = () => {
    if (!visible) return
    maxHeight = (domContainer!.parentNode as HTMLElement).clientHeight * 0.8
  }
  $effect(() => {
    if (!visible) {
      prevForce?.focus()
      return
    }
    prevForce = document.activeElement as HTMLElement | null
    void tick().then(() => {
      handleResize()
      domInput?.focus()
    })
  })
  $effect(() => {
    if (!visible) return
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    list
    handleDelaySearch()
  })
  onMount(() => {
    const unsub = keyboardEvent.onAnyKey((event) => {
      // console.log(event)
      switch (event.key) {
        case 'arrowup':
        case 'arrowdown':
          event.event?.preventDefault()
          break
      }
      if (event.type == 'down') {
        switch (event.key) {
          case 'arrowup':
            if (resultList.length) {
              selectIndex = selectIndex - 1 < -1 ? resultList.length - 1 : selectIndex - 1
              handleScrollList()
            } else if (selectIndex > -1) {
              selectIndex = -1
            }
            break
          case 'arrowdown':
            if (resultList.length) {
              selectIndex = selectIndex + 1 < resultList.length ? selectIndex + 1 : 0
              handleScrollList()
            } else if (selectIndex > -1) {
              selectIndex = -1
            }
            break
          case 'enter':
          case 'mod+enter':
            if (selectIndex < 0) return
            event.event?.preventDefault()
            handleListClick(selectIndex, event.key == 'mod+enter')
            break
          case 'escape':
            event.event?.preventDefault()
            // event.stopPropagation()
            if (text.length > 0) {
              text = ''
              setList([])
            } else {
              handleHide()
            }
            break
        }
      }
    })
    // const unsub = keyboardEvent.on('arrowdown', event => {
    //   event.event?.preventDefault()
    //   console.log('arrowdown')
    // })
    // const unsub2 = keyboardEvent.on('arrowup', event => {
    //   event.event?.preventDefault()
    //   console.log('arrowup')
    // })
    // const unsub3 = keyboardEvent.on('arrowup_down', event => {
    //   console.log('object')
    //   if (resultList.length) {
    //     selectIndex = selectIndex - 1 < -1 ? resultList.length - 1 : selectIndex - 1
    //     handleScrollList()
    //   } else if (selectIndex > -1) {
    //     selectIndex = -1
    //   }
    // })
    // const unsub4 = keyboardEvent.on('arrowdown_down', event => {
    //   if (resultList.length) {
    //     selectIndex = selectIndex + 1 < resultList.length ? selectIndex + 1 : 0
    //     handleScrollList()
    //   } else if (selectIndex > -1) {
    //     selectIndex = -1
    //   }
    // })
    // const unsub5 = keyboardEvent.on('enter_down', event => {
    //   event.event?.preventDefault()
    // })
    // const unsub6 = keyboardEvent.on('escape_down', event => {
    //   event.event?.preventDefault()
    //   event.stopPropagation()
    //   if (text.length > 0) {
    //     text = ''
    //     resultList = []
    //   } else {
    //     handleHide()
    //   }
    // })
    // const unsub7 = keyboardEvent.on('mod_down', event => {
    //   event.event?.preventDefault()
    //   isModDown ||= true
    // })
    // const unsub8 = keyboardEvent.on('mod_up', event => {
    //   event.event?.preventDefault()
    //   isModDown &&= false
    // })
    const unsub2 = keyboardEvent.on('mod+f_down', (event) => {
      event.event?.preventDefault()
      event.stopPropagation()
      if (visible) {
        domInput!.focus()
      } else {
        visible = true
      }
    })
    window.addEventListener('resize', handleResize)

    return () => {
      unsub()
      unsub2()
      window.removeEventListener('resize', handleResize)
    }
  })
</script>

<Portal to="#view">
  {#if visible}
    <div
      transition:fly={{ y: -30 }}
      class="search"
      bind:this={domContainer}
      onoutroend={() => {
        height = 0
      }}
    >
      <div class="form">
        <input
          bind:this={domInput}
          bind:value={text}
          class="ignore-esc"
          placeholder={$t('search.placeholder')}
          oninput={handleDelaySearch}
          oncontextmenu={handleContextMenu}
        />
        <button type="button" onclick={handleHide} aria-label={$t('btn_cancel')}>
          <svg version="1.1" height="70%" viewBox="0 0 212.982 212.982">
            <use xlink:href="#icon-delete" />
          </svg>
        </button>
      </div>
      <div class="list-container" style={listStyle}>
        <div bind:this={domList} class="list" {@attach verticalScrollbar({ offset: '0', autoHide: false })}>
          {#each resultList as item, index (item.id)}
            <div
              tabindex="0"
              role="button"
              class="list-item"
              class:select={selectIndex === index}
              onkeydown={() => {}}
              onmouseenter={() => {
                selectIndex = index
              }}
              onclick={() => {
                handleListClick(index, false)
              }}
            >
              <div class="img"></div>
              <div class="text">
                <h3 class="text">
                  {buildMusicName(settingState.setting['download.fileName'], item.name, item.singer)}
                </h3>
                {#if item.meta.albumName}
                  <h3 class="text album-name">{item.meta.albumName}</h3>
                {/if}
              </div>
              <div class="source">{buildSourceLabel(item)}</div>
            </div>
          {/each}
        </div>
      </div>
    </div>
  {/if}
</Portal>

<style lang="less">
  .search {
    position: absolute;
    top: 12px;
    left: 16px;
    z-index: 45;
    display: flex;
    flex-flow: column nowrap;
    width: min(440px, calc(100% - 32px));
    color: var(--journal-ink);
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-md);
    overflow: hidden;

    .form {
      position: relative;
      display: flex;
      align-items: center;
      height: 36px;
      border-bottom: 1px solid var(--journal-line);

      input {
        flex: auto;
        min-width: 0;
        height: 100%;
        padding: 0 10px;
        font-size: 13.5px;
        color: var(--journal-ink);
        outline: none;
        background-color: transparent;
        border: none;
        user-select: text;

        &::placeholder {
          color: var(--journal-muted);
        }
      }

      button {
        display: flex;
        flex: none;
        align-items: center;
        justify-content: center;
        width: 34px;
        height: 100%;
        padding: 8px;
        color: var(--journal-muted);
        cursor: pointer;
        background-color: transparent;
        border: none;
        transition:
          background-color 0.16s ease,
          color 0.16s ease;

        &:hover {
          color: var(--journal-ink);
          background-color: var(--journal-wash-soft);
        }
        &:active {
          background-color: var(--journal-wash);
        }
        &:focus-visible {
          outline: 2px solid var(--journal-focus);
          outline-offset: -2px;
        }
      }
    }

    .list-container {
      position: relative;
      overflow: hidden;
      transition: height 0.2s ease;
    }

    .list {
      position: relative;
      max-height: 100%;
      padding: 4px;
      font-size: 13px;
    }

    .list-item {
      position: relative;
      display: flex;
      flex-flow: row nowrap;
      align-items: center;
      padding: 7px 8px;
      line-height: 1.35;
      cursor: pointer;
      border-radius: var(--journal-radius-sm);
      transition: background-color 0.14s ease;

      &.select {
        color: var(--journal-accent);
        background-color: var(--journal-wash);
      }
    }
  }

  .img {
    flex: none;
  }
  .text {
    flex: auto;
    min-width: 0;
    font-size: 13px;
    font-weight: 500;
    .mixin-ellipsis-1();
  }
  .album-name {
    font-size: 12px;
    font-weight: 400;
    color: var(--journal-muted);
    .mixin-ellipsis-1();
  }
  .source {
    display: flex;
    flex: none;
    align-items: center;
    padding: 0 6px;
    font-size: 11.5px;
    color: var(--journal-muted);
  }
</style>
