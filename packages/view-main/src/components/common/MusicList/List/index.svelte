<script lang="ts">
  import VirtualizedList from '@/components/base/VirtualizedList.svelte'
  import { useListItemHeight } from '@/modules/app/reactive.svelte'
  import Menu from './Menu.svelte'
  import ListItem from './ListItem.svelte'
  import { musicClick, playMusic } from './action'
  import { playMusicInfo } from '@/modules/player/reactive.svelte'
  import Header from './Header.svelte'
  import type { ListInfo } from '../type'
  import { useSelect } from './useSelect.svelte'
  import { useHotkey } from './useHotkey.svelte'
  import SearchList from './components/SearchList.svelte'
  import DuplicateMusicModal from './components/DuplicateMusicModal/index.svelte'
  import { type ComponentExports, onMount, untrack } from 'svelte'
  import Empty from '@/components/material/Empty.svelte'
  import ListSortModal from './components/ListSortModal.svelte'
  import { appEvent } from '@/modules/app/store/event'
  import { entityStore } from '@/stores/entities.svelte'
  import { getListMetaInfo } from '../shared'

  let {
    source,
    listinfo,
    list,
    multimode = $bindable(),
    finding = $bindable(),
    duplicate = $bindable(),
    listsort = $bindable(),
    loaded,
    onscroll,
  }: {
    listinfo: ListInfo
    list: Koda.Music.MusicInfo[]
    source: Koda.Player.SourceType
    multimode: boolean
    finding: boolean
    duplicate: boolean
    listsort: boolean
    loaded: boolean
    onscroll?: (pos: number) => void
  } = $props()

  let virtualizedList = $state<ComponentExports<typeof VirtualizedList<Koda.Music.MusicInfo>> | null>(null)

  let playingIndex = $derived.by(() => {
    const playing = $playMusicInfo
    if (!playing || playing.listId != listinfo.id) return -1
    const playingTrackId = entityStore.resolveTrackId(playing.musicInfo)
    return list.findIndex((m) => entityStore.resolveTrackId(m) === playingTrackId)
  })
  let listItemHeight = useListItemHeight(3.2)
  let picwidth = $derived(listItemHeight.val * 0.8)
  let picStyle = $derived(`height:${picwidth}px; width:${picwidth}px;`)
  let activeIndex = $state(-1)
  let itv: number | null = null
  let unmounted = false
  const clearIntv = () => {
    if (!itv) return
    clearInterval(itv)
    itv = null
  }

  const scrollToIndex = (idx: number, animate = true) => {
    clearIntv()
    virtualizedList?.scrollToIndex(idx, -100, animate, (end) => {
      if (!end || unmounted) return
      clearIntv()
      activeIndex = idx
      let count = 0
      let curItv = setInterval(() => {
        if (curItv != itv) return
        activeIndex = ++count % 2 ? -1 : idx
        if (count > 2) clearIntv()
      }, 400)
      itv = curItv
    })
  }
  let select = useSelect({
    get isShiftDown() {
      return hotkey.isShiftDown
    },
    get list() {
      return list
    },
  })
  let hotkey = useHotkey({
    getListEl() {
      return virtualizedList?.getListEl()
    },
    selectAll() {
      multimode ||= true
      select.override([...list])
    },
  })

  const selectedSet = $derived.by(() => {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const set = new Set<string>()
    for (const item of select.list) {
      set.add(entityStore.resolveTrackId(item))
    }
    return set
  })

  let prevListId = ''
  let menu = $state<ComponentExports<typeof Menu> | null>(null)
  $effect(() => {
    if (multimode) {
      untrack(() => {
        const len = list.length
        if (select.selectIndex < len) return
        select.setSelectIndex(len ? len - 1 : 0)
      })
    } else {
      select.clearSelect()
    }
  })
  $effect(() => {
    const currentListId = listinfo.id
    const currentItems = list
    untrack(() => {
      if (currentListId !== prevListId) {
        prevListId = currentListId
        select.clearSelect()
        return
      }
      if (!select.list.length) return
      // Reconcile selection in place when the same list updates instead of wiping user multi-selection.
      // eslint-disable-next-line svelte/prefer-svelte-reactivity
      const byTrackId = new Map<string, Koda.Music.MusicInfo>()
      for (const item of currentItems) {
        byTrackId.set(entityStore.resolveTrackId(item), item)
      }
      const nextSelected: Koda.Music.MusicInfo[] = []
      for (const sel of select.list) {
        const matched = byTrackId.get(entityStore.resolveTrackId(sel))
        if (matched) nextSelected.push(matched)
      }
      if (
        nextSelected.length !== select.list.length ||
        nextSelected.some((item, i) => item !== select.list[i])
      ) {
        select.override(nextSelected)
      }
    })
  })
  onMount(() => {
    const unsub = appEvent.on('scrollListTo', (listId, musicId) => {
      if (listinfo.id != listId) return
      const targetTrackId = entityStore.resolveTrackId(musicId)
      const idx = list.findIndex((m) => entityStore.resolveTrackId(m) === targetTrackId)
      if (idx < 0) return
      scrollToIndex(idx)
    })
    return () => {
      if (itv) clearInterval(itv)
      unmounted = true
      unsub()
    }
  })
  export const setScrollPosition = (number: number, animate?: boolean) => {
    virtualizedList?.scrollTo(number, animate)
  }
  export const setScrollIndex = (number: number, animate = false) => {
    scrollToIndex(number, animate)
  }
  export const getScrollPosition = () => {
    return virtualizedList?.getScrollTop() ?? 0
  }
</script>

<div class="list-shell">
  <Header
    {multimode}
    {picwidth}
    selectall={list.length > 0 && select.list.length == list.length}
    disabledselect={!list.length}
    onselectall={(all) => {
      select.override(all ? [...list] : [])
    }}
  />
  {#if list.length}
    <div class="container">
      <VirtualizedList
        {list}
        keyname="id"
        itemheight={listItemHeight.val}
        bind:this={virtualizedList}
        containerclass="my-list"
        {onscroll}
      >
        {#snippet row(item, index)}
          <ListItem
            musicinfo={item}
            listid={listinfo.id}
            {source}
            active={activeIndex == index}
            selected={selectedSet.has(entityStore.resolveTrackId(item))}
            selectedactive={hotkey.isShiftDown && select.selectIndex == index}
            {index}
            {picStyle}
            playing={playingIndex == index}
            oncontextmenu={(event) => {
              event.preventDefault()
              event.stopPropagation()
              activeIndex = index
              menu!.show(
                {
                  listId: listinfo.id,
                  musicInfo: item,
                  selectedList: select.list,
                  onRemoveAllSelected() {
                    multimode = false
                  },
                },
                { x: event.pageX, y: event.pageY }
              )
            }}
            onclick={(isKey) => {
              if (multimode || hotkey.isKeyMultiKeyDown()) {
                multimode ||= true
                select.handleSelect(index)
              } else {
                select.setSelectIndex(index)
                void musicClick(list, listinfo.id, item, source, getListMetaInfo(listinfo))
                if (isKey) {
                  void musicClick(list, listinfo.id, item, source, getListMetaInfo(listinfo))
                }
              }
            }}
            onplay={() => {
              void playMusic(listinfo.id, list, item, source, getListMetaInfo(listinfo))
            }}
          />
        {/snippet}
      </VirtualizedList>
      <Menu
        bind:this={menu}
        {source}
        onplay={async (musicInfo) => {
          void playMusic(listinfo.id, list, musicInfo, source, getListMetaInfo(listinfo))
        }}
        onhide={() => {
          activeIndex = -1
        }}
        oncancelmulti={() => {
          multimode = false
        }}
      />
    </div>
  {:else if loaded}
    <Empty />
  {/if}
</div>
<SearchList
  bind:visible={finding}
  {list}
  onselect={(idx, isPlay) => {
    if (isPlay) {
      void playMusic(listinfo.id, list, list[idx], source, getListMetaInfo(listinfo))
    } else {
      scrollToIndex(idx)
    }
  }}
/>
<DuplicateMusicModal bind:visible={duplicate} {listinfo} />
<ListSortModal bind:visible={listsort} {listinfo} />

<style lang="less">
  .list-shell {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-width: 0;
    min-height: 0;
    container: music-list / inline-size;
  }

  .container {
    flex: auto;
    min-height: 0;
    padding: 0 clamp(8px, 1.8vw, 22px);
    overflow: hidden;
  }
</style>
