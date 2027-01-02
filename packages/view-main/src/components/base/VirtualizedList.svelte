<script lang="ts" generics="T extends object">
  import { onMount, type Snippet, tick } from 'svelte'
  import { debounce, handleScroll } from './utils'
  import type { MouseEventHandler } from 'svelte/elements'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import { onDomSizeChanged } from '@koda/web'

  let {
    row,
    footer,
    listel = 'ul',
    containerclass,
    listitemel = 'li',
    contentclass,
    itemheight,
    keyname,
    list,
    scrollbaroffset = '4px',
    scrollbarwidth = '6px',
    contain = 'strict',
    onscroll: _onscroll,
    initialscrollindex,
    initialscrollindexoffset,
    oncontextmenu,
  }: {
    row: Snippet<[T, number]>
    footer?: Snippet
    listel?: string
    containerclass?: string
    listitemel?: string
    contentclass?: string
    scrollbaroffset?: string
    scrollbarwidth?: string
    contain?: string
    itemheight: number
    initialscrollindex?: number
    initialscrollindexoffset?: number
    keyname: string
    list: T[]
    onscroll?: (pos: number) => void
    oncontextmenu?: MouseEventHandler<HTMLDivElement>
  } = $props()

  interface ListItem {
    item: T
    top: number
    style: string
    index: number
    key: string
  }
  let views = $state.raw<ListItem[]>([])
  let domScrollContainer: HTMLElement
  let isListScrolling = $state(false)
  let startIndex = -1
  let endIndex = -1
  let scrollTop = -1
  let cachedList: ListItem[] = []
  let cancelScroll: null | (() => void) = null
  let rafId = 0
  let unmounted = false
  let isAutoScrolling = false
  let scrollToValue = 0

  const cancelPendingRaf = () => {
    if (!rafId) return
    cancelAnimationFrame(rafId)
    rafId = 0
  }

  const createList = (startIndex: number, endIndex: number) => {
    const cache = cachedList.slice(startIndex, endIndex)
    return list.slice(startIndex, endIndex).map((item, i) => {
      if (cache[i] && cache[i].item === item) return cache[i]
      const top = (startIndex + i) * itemheight
      const index = startIndex + i
      return (cachedList[index] = {
        item,
        top,
        style: `position:absolute; left:0; right:0; top:${top}px; height:${itemheight}px;`,
        index,
        key: item[keyname as keyof T] as string,
      })
    })
  }

  const updateView = (currentScrollTop?: number) => {
    const container = domScrollContainer as HTMLElement | undefined
    if (unmounted || !container) return
    const nextScrollTop = currentScrollTop ?? container.scrollTop
    const currentStartIndex = Math.floor(nextScrollTop / itemheight)
    const scrollContainerHeight = container.clientHeight
    const currentEndIndex = currentStartIndex + Math.ceil(scrollContainerHeight / itemheight)
    const continuous = currentStartIndex <= endIndex && currentEndIndex >= startIndex
    const currentStartRenderIndex = Math.max(currentStartIndex - 1, 0)
    const currentEndRenderIndex = currentEndIndex + 1

    if (continuous && nextScrollTop == scrollTop && endIndex >= currentEndIndex) return
    cancelPendingRaf()
    rafId = requestAnimationFrame(() => {
      rafId = 0
      if (unmounted) return
      views = createList(currentStartRenderIndex, currentEndRenderIndex)
    })
    startIndex = currentStartIndex
    endIndex = currentEndIndex
    scrollTop = nextScrollTop
  }

  const setStopScrollStatus = debounce(() => {
    isListScrolling = false
  }, 200)
  const onScroll = () => {
    const container = domScrollContainer as HTMLElement | undefined
    if (!container) return
    isListScrolling ||= true
    setStopScrollStatus()

    const currentScrollTop = container.scrollTop
    if (Math.abs(currentScrollTop - scrollTop) > itemheight * 0.6) {
      updateView(currentScrollTop)
    }
    _onscroll?.(currentScrollTop)
  }

  export const scrollTo = (scrollTop: number, animate = false, onScrollEnd?: (end: boolean) => void) => {
    const container = domScrollContainer as HTMLElement | undefined
    if (!container) {
      onScrollEnd?.(false)
      return
    }
    if (onScrollEnd) {
      void new Promise<void>((resolve) => {
        if (cancelScroll) cancelScroll()
        resolve()
      }).then(() => {
        if (unmounted || !(domScrollContainer as HTMLElement | undefined)) {
          onScrollEnd(false)
          return
        }
        if (animate) {
          isAutoScrolling = true
          scrollToValue = scrollTop
          cancelScroll = handleScroll(
            container,
            scrollTop,
            300,
            () => {
              cancelScroll = null
              isAutoScrolling = false
              onScrollEnd(true)
            },
            () => {
              cancelScroll = null
              isAutoScrolling = false
              onScrollEnd(false)
            }
          )
        } else {
          container.scrollTop = scrollTop
          requestAnimationFrame(() => {
            onScrollEnd(true)
          })
        }
      })
    } else {
      container.scrollTo({
        top: scrollTop,
        behavior: animate ? 'smooth' : 'instant',
      })
    }
  }

  export const scrollToIndex = (index: number, offset = 0, animate = false, onScrollEnd?: (end: boolean) => void) => {
    scrollTo(Math.max(index * itemheight + offset, 0), animate, onScrollEnd)
  }

  export const getScrollTop = () => {
    const container = domScrollContainer as HTMLElement | undefined
    return isAutoScrolling ? scrollToValue : (container?.scrollTop ?? 0)
  }

  export const getListEl = (): HTMLElement => {
    return domScrollContainer
  }

  let contentStyle = $derived(
    `display: block; position: relative; height: ${list.length * itemheight}px; pointer-events: ${isListScrolling ? 'none' : 'auto'}`
  )

  const handleReset = (nextList: unknown[]) => {
    cancelPendingRaf()
    cachedList = Array(nextList.length)
    startIndex = -1
    endIndex = -1
    if (cachedList.length) {
      void tick().then(() => {
        if (!unmounted) updateView()
      })
    } else {
      views = []
    }
  }
  const handleItemHeightChange = (...tracking: unknown[]) => {
    handleReset(list)
  }
  $effect.pre(() => {
    handleItemHeightChange(itemheight, list)
  })

  let timeout: number | null
  const handleResize = () => {
    if (timeout) clearTimeout(timeout)
    timeout = window.setTimeout(() => {
      timeout = null
      updateView()
    }, 50)
  }
  onMount(() => {
    unmounted = false
    const container = domScrollContainer as HTMLElement | undefined
    if (!container) return
    container.addEventListener('scroll', onScroll, {
      capture: false,
      passive: true,
    })
    cachedList = Array(list.length)
    startIndex = -1
    endIndex = -1
    if (initialscrollindex != null) {
      void tick().then(() => {
        if (!unmounted) scrollToIndex(initialscrollindex, initialscrollindexoffset || 0, false)
      })
    }
    if (cachedList.length) {
      void tick().then(() => {
        if (!unmounted) updateView()
      })
    }
    window.addEventListener('resize', handleResize)
    const unsubSize = onDomSizeChanged(container, handleResize)
    return () => {
      unmounted = true
      cancelPendingRaf()
      container.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', handleResize)
      unsubSize()
      if (timeout) clearTimeout(timeout)
      if (cancelScroll) cancelScroll()
    }
  })
</script>

<div
  bind:this={domScrollContainer}
  class={containerclass}
  {@attach verticalScrollbar({ offset: scrollbaroffset, scrollbarWidth: scrollbarwidth })}
  tabindex="0"
  role="listbox"
  style="position: relative; display: block; height: 100%; overflow-y: auto;"
  style:contain
  {oncontextmenu}
>
  <svelte:element this={listel} class={contentclass} style={contentStyle}>
    {#each views as item (item.key)}
      <svelte:element this={listitemel} style={item.style} style:contain="strict">
        {@render row(item.item, item.index)}
      </svelte:element>
    {/each}
  </svelte:element>
  {#if footer}
    {@render footer()}
  {/if}
</div>
