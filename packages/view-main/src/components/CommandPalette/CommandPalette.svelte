<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { LIST_IDS } from '@koda/common/constants'
  import { DEFAULT_DARK_SKIN_ID, DEFAULT_LIGHT_SKIN_ID, SKIN_LIST, SKIN_MAP } from '@koda/theme/skins-meta.js'
  import { _locale } from '@/plugins/i18n'
  import { push } from '@/plugins/routes'
  import { toOnlineSearch } from '@/modules/resource/actions'
  import {
    playList,
    setVolumeMute,
    skipNext,
    skipPrev,
    togglePlay,
  } from '@/modules/player/actions'
  import { musicInfo, playing, volumeMute } from '@/modules/player/reactive.svelte'
  import { useNextTogglePlay } from '@/shared/compositions/useNextTogglePlay.svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { selectSkin, skinState } from '@/modules/theme/skinController.svelte'
  import { startRoam, toggleRoamPlay } from '@/modules/roam/index.svelte'
  import { extensionState } from '@/modules/extension/store/state'
  import { musicSearch } from '@/shared/ipc/resource'
  import { useOnlineResourceAvailable } from '@/views/Online/shared.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import {
    highlightTextSegments,
    isCommandPaletteShortcut,
    isImeComposing,
    rankCommands,
    stepSelectionIndex,
    type CommandGroup,
    type CommandItem,
  } from './commandPalette'
  import { closeCommandPalette, commandPaletteState, toggleCommandPalette } from './state.svelte'

  const onlineResourceAvailable = useOnlineResourceAvailable()
  const togglePlayMethod = useSettingValue('player.togglePlayMethod')
  const nextTogglePlay = useNextTogglePlay()

  let query = $state('')
  let selectedIndex = $state(0)
  let composing = $state(false)
  let liveTracks = $state<Koda.Music.MusicInfo[]>([])
  let liveSearching = $state(false)

  let inputEl = $state<HTMLInputElement | null>(null)
  let listEl = $state<HTMLDivElement | null>(null)
  let previouslyFocused: HTMLElement | null = null
  let liveSearchTimer: ReturnType<typeof setTimeout> | null = null
  let liveSearchSeq = 0

  const isZh = $derived($_locale.startsWith('zh'))
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
  const modKeyLabel = isMac ? '⌘K' : 'Ctrl K'

  const groupLabels = $derived<Record<CommandGroup, string>>(
    isZh
      ? {
          search: '快捷搜索与直达播放',
          playback: '播放控制',
          navigation: '页面导航',
          theme: '主题与皮肤',
        }
      : {
          search: 'Quick Search & Instant Play',
          playback: 'Playback',
          navigation: 'Navigation',
          theme: 'Theme & Skins',
        }
  )

  const PLAY_MODE_CYCLE: readonly Koda.AppSetting['player.togglePlayMethod'][] = [
    'listLoop',
    'random',
    'singleLoop',
    'list',
  ]

  const cyclePlayMode = () => {
    const idx = PLAY_MODE_CYCLE.indexOf(togglePlayMethod.val)
    const next = PLAY_MODE_CYCLE[(idx + 1) % PLAY_MODE_CYCLE.length]
    nextTogglePlay.toggleMode(next)
  }

  const pickPreferredSearchSource = (): Koda.Extension.ResourceItem | null => {
    const list = extensionState.resourceList.resources.musicSearch ?? []
    if (!list.length) return null
    return list[0]
  }

  const runLiveTrackSearch = (raw: string) => {
    const trimmed = raw.trim()
    if (liveSearchTimer) {
      clearTimeout(liveSearchTimer)
      liveSearchTimer = null
    }
    const seq = ++liveSearchSeq
    if (!onlineResourceAvailable.val || trimmed.length < 2) {
      liveTracks = []
      liveSearching = false
      return
    }
    const source = pickPreferredSearchSource()
    if (!source) {
      liveTracks = []
      liveSearching = false
      return
    }

    liveSearching = true
    liveSearchTimer = setTimeout(() => {
      void musicSearch({
        extensionId: source.extensionId,
        source: source.id,
        name: trimmed,
        artist: '',
        page: 1,
        limit: 5,
      })
        .then((res) => {
          if (seq !== liveSearchSeq) return
          liveTracks = res.list.slice(0, 5)
        })
        .catch(() => {
          if (seq !== liveSearchSeq) return
          liveTracks = []
        })
        .finally(() => {
          if (seq === liveSearchSeq) liveSearching = false
        })
    }, 220)
  }

  const closePalette = (restoreFocus = true) => {
    if (!commandPaletteState.open) return
    if (liveSearchTimer) {
      clearTimeout(liveSearchTimer)
      liveSearchTimer = null
    }
    liveSearchSeq += 1
    liveTracks = []
    liveSearching = false
    query = ''
    selectedIndex = 0
    closeCommandPalette()
    if (restoreFocus && previouslyFocused?.isConnected) {
      const target = previouslyFocused
      previouslyFocused = null
      void tick().then(() => target.focus())
    } else {
      previouslyFocused = null
    }
  }

  $effect(() => {
    if (!commandPaletteState.open) return
    untrack(() => {
      previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const initial = commandPaletteState.initialQuery
      query = initial
      selectedIndex = 0
      if (initial.trim().length >= 2) {
        runLiveTrackSearch(initial)
      }
      void tick().then(() => {
        inputEl?.focus()
        inputEl?.select()
      })
    })
  })

  const baseCommands = $derived.by<CommandItem[]>(() => {
    const currentTrackName = $musicInfo.id ? $musicInfo.name : ''
    const isPlaying = $playing
    const isMuted = $volumeMute
    const currentMode = togglePlayMethod.val
    const darkSkin = skinState.meta.isDark

    const items: CommandItem[] = [
      // Playback controls
      {
        id: 'playback:toggle',
        title: isPlaying
          ? isZh
            ? '暂停播放'
            : 'Pause Playback'
          : isZh
            ? '开始播放'
            : 'Play Music',
        subtitle: currentTrackName || (isZh ? '切换播放 / 暂停' : 'Toggle play / pause'),
        group: 'playback',
        icon: isPlaying ? 'pause' : 'play',
        keywords: ['play', 'pause', 'toggle', 'resume', 'music', '播放', '暂停'],
        priority: 40,
        execute: () => togglePlay(),
      },
      {
        id: 'playback:next',
        title: isZh ? '下一首' : 'Next Track',
        subtitle: isZh ? '切换到播放列表下一曲' : 'Skip to the next song',
        group: 'playback',
        icon: 'skip-next',
        keywords: ['next', 'skip', 'forward', '下一首', '切歌'],
        priority: 35,
        execute: () => void skipNext(),
      },
      {
        id: 'playback:prev',
        title: isZh ? '上一首' : 'Previous Track',
        subtitle: isZh ? '返回播放列表上一曲' : 'Go back to the previous song',
        group: 'playback',
        icon: 'skip-prev',
        keywords: ['previous', 'prev', 'back', '上一首'],
        priority: 30,
        execute: () => void skipPrev(),
      },
      {
        id: 'playback:mode-cycle',
        title: isZh ? '切换循环 / 随机播放模式' : 'Toggle Loop / Shuffle Mode',
        subtitle: isZh ? `当前：${nextTogglePlay.name}` : `Current: ${nextTogglePlay.name}`,
        group: 'playback',
        icon: currentMode === 'random' ? 'list-random' : currentMode === 'singleLoop' ? 'list-single-loop' : 'list-loop',
        keywords: ['loop', 'shuffle', 'random', 'repeat', 'mode', '循环', '随机', '单曲循环'],
        priority: 25,
        execute: cyclePlayMode,
      },
      {
        id: 'playback:shuffle',
        title: isZh ? '开启随机播放' : 'Switch to Shuffle Mode',
        subtitle: isZh ? '随机打乱队列顺序播放' : 'Play queue in shuffled order',
        group: 'playback',
        icon: 'list-random',
        active: currentMode === 'random',
        keywords: ['shuffle', 'random', '随机'],
        priority: 20,
        execute: () => nextTogglePlay.toggleMode('random'),
      },
      {
        id: 'playback:loop-list',
        title: isZh ? '切换为列表循环' : 'Switch to List Loop',
        subtitle: isZh ? '顺序循环播放当前队列' : 'Loop through the entire queue',
        group: 'playback',
        icon: 'list-loop',
        active: currentMode === 'listLoop',
        keywords: ['loop', 'list', 'repeat', '列表循环'],
        priority: 18,
        execute: () => nextTogglePlay.toggleMode('listLoop'),
      },
      {
        id: 'playback:loop-single',
        title: isZh ? '切换为单曲循环' : 'Switch to Single Track Loop',
        subtitle: isZh ? '循环播放当前单曲' : 'Repeat current song continuously',
        group: 'playback',
        icon: 'list-single-loop',
        active: currentMode === 'singleLoop',
        keywords: ['single', 'repeat one', 'loop one', '单曲循环'],
        priority: 16,
        execute: () => nextTogglePlay.toggleMode('singleLoop'),
      },
      {
        id: 'playback:mute',
        title: isMuted ? (isZh ? '取消静音' : 'Unmute Audio') : isZh ? '静音' : 'Mute Audio',
        subtitle: isZh ? '快速切换输出静音状态' : 'Toggle audio output mute',
        group: 'playback',
        icon: isMuted ? 'volume-high' : 'volume-mute',
        keywords: ['mute', 'unmute', 'volume', 'sound', '静音', '音量'],
        priority: 14,
        execute: () => setVolumeMute(!isMuted),
      },

      // Navigation
      {
        id: 'nav:discover',
        title: isZh ? '前往发现页' : 'Go to Discover',
        subtitle: isZh ? '唱片月刊精选、漫游电台与榜单' : 'Editorial selections, Roam radio, and charts',
        group: 'navigation',
        icon: 'home',
        keywords: ['discover', 'home', 'journal', '发现', '首页'],
        priority: 40,
        execute: () => void push('/'),
      },
      {
        id: 'nav:search',
        title: isZh ? '前往搜索' : 'Go to Search',
        subtitle: isZh ? '搜索全网歌曲、歌手与歌单' : 'Search songs, artists, and playlists',
        group: 'navigation',
        icon: 'search',
        keywords: ['search', 'find', 'songs', '搜索', '找歌'],
        priority: 38,
        execute: () => void toOnlineSearch(''),
      },
      {
        id: 'nav:favorites',
        title: isZh ? '前往我喜欢的音乐' : 'Go to Favorites',
        subtitle: isZh ? '打开收藏夹曲库' : 'Open your favorited tracks',
        group: 'navigation',
        icon: 'love',
        keywords: ['favorites', 'love', 'liked', 'library', '喜欢', '收藏'],
        priority: 34,
        execute: () => void push('/library', { id: LIST_IDS.LOVE }),
      },
      {
        id: 'nav:downloads',
        title: isZh ? '前往我的下载' : 'Go to Downloads',
        subtitle: isZh ? '管理离线单曲、歌单缓存与下载队列' : 'Manage offline tracks, collections, and queue',
        group: 'navigation',
        icon: 'download',
        keywords: ['downloads', 'offline', 'cache', '下载', '离线'],
        priority: 30,
        execute: () => void push('/download'),
      },
      {
        id: 'nav:roam',
        title: isZh ? '开启私人漫游电台' : 'Start Private Roam Radio',
        subtitle: isZh ? '前往发现页并启动个性化共现选歌' : 'Open Discover and start personalized Roam radio',
        group: 'navigation',
        icon: 'vinyl',
        keywords: ['roam', 'radio', 'fm', '漫游', '电台', '私人漫游'],
        priority: 28,
        execute: async () => {
          await push('/')
          await toggleRoamPlay()
        },
      },
      {
        id: 'nav:roam-fresh',
        title: isZh ? '换一批私人漫游曲目' : 'Refresh Roam Radio Session',
        subtitle: isZh ? '立即生成新一轮漫游推荐队列' : 'Start a fresh personalized Roam queue',
        group: 'navigation',
        icon: 'refresh',
        keywords: ['roam', 'radio', 'refresh', '漫游', '换一批'],
        priority: 20,
        execute: async () => {
          await push('/')
          await startRoam()
        },
      },
      {
        id: 'nav:charts',
        title: isZh ? '前往排行榜' : 'Go to Top Charts',
        subtitle: isZh ? '浏览各大音源热歌榜单' : 'Browse trending music charts',
        group: 'navigation',
        icon: 'increase',
        keywords: ['charts', 'top', 'ranking', '榜单', '排行榜'],
        priority: 22,
        execute: () => void push('/online', { t: 'topSongs' }),
      },
      {
        id: 'nav:settings',
        title: isZh ? '打开设置' : 'Open Settings',
        subtitle: isZh ? '外观皮肤、播放体验与快捷键配置' : 'Appearance, playback, and shortcut preferences',
        group: 'navigation',
        icon: 'settings',
        keywords: ['settings', 'preferences', 'config', '设置', '偏好'],
        priority: 24,
        execute: () => void push('/settings', { type: 'app' }),
      },
      {
        id: 'nav:source-diagnostics',
        title: isZh ? '打开音源健康诊断' : 'Open Source Diagnostics',
        subtitle: isZh ? '查看多源可用率、延迟与回退状态' : 'Inspect source health, latency, and diagnostics',
        group: 'navigation',
        icon: 'tune',
        keywords: ['source', 'diagnostics', 'health', 'slo', 'debug', '音源', '诊断', '健康'],
        priority: 26,
        execute: () => void push('/settings', { type: 'app', id: 'sourceHealth' }),
      },

      // Theme / Skin Switcher
      {
        id: 'theme:toggle-brightness',
        title: darkSkin
          ? isZh
            ? `切换为浅色主题（${SKIN_MAP[DEFAULT_LIGHT_SKIN_ID].name}）`
            : 'Switch to Light Theme (Aurora Day)'
          : isZh
            ? `切换为深色主题（${SKIN_MAP[DEFAULT_DARK_SKIN_ID].name}）`
            : 'Switch to Dark Theme (Aurora Night)',
        subtitle: isZh
          ? `在${SKIN_MAP[DEFAULT_LIGHT_SKIN_ID].name}与${SKIN_MAP[DEFAULT_DARK_SKIN_ID].name}之间快速切换`
          : 'Quickly toggle between Aurora Day and Aurora Night',
        group: 'theme',
        swatch: darkSkin ? SKIN_MAP[DEFAULT_LIGHT_SKIN_ID].previewGradient : SKIN_MAP[DEFAULT_DARK_SKIN_ID].previewGradient,
        keywords: ['theme', 'light', 'dark', 'mode', 'skin', 'aurora', '主题', '浅色', '深色', '暗黑', '极光'],
        priority: 40,
        execute: () => void selectSkin(darkSkin ? DEFAULT_LIGHT_SKIN_ID : DEFAULT_DARK_SKIN_ID),
      },
      {
        id: 'theme:system',
        title: isZh ? '跟随系统浅色 / 深色主题' : 'Match System Theme (Light / Dark)',
        subtitle: isZh
          ? `依据系统色彩偏好自动选用${SKIN_MAP[DEFAULT_LIGHT_SKIN_ID].name}或${SKIN_MAP[DEFAULT_DARK_SKIN_ID].name}`
          : 'Apply Aurora Day or Aurora Night based on OS preference',
        group: 'theme',
        swatch: `linear-gradient(135deg, ${SKIN_MAP[DEFAULT_DARK_SKIN_ID].paper} 50%, ${SKIN_MAP[DEFAULT_LIGHT_SKIN_ID].paper} 50%)`,
        keywords: ['theme', 'system', 'auto', 'os', 'aurora', '系统', '跟随系统'],
        priority: 36,
        execute: () => {
          const prefersDark =
            typeof window !== 'undefined' &&
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-color-scheme: dark)').matches
          void selectSkin(prefersDark ? DEFAULT_DARK_SKIN_ID : DEFAULT_LIGHT_SKIN_ID)
        },
      },
    ]

    for (const skin of SKIN_LIST) {
      items.push({
        id: `theme:skin:${skin.id}`,
        title: isZh ? `切换皮肤：${skin.name}` : `Theme: ${skin.name}`,
        subtitle: skin.isDark
          ? isZh
            ? '深色风格皮肤'
            : 'Dark skin'
          : isZh
            ? '浅色风格皮肤'
            : 'Light skin',
        group: 'theme',
        swatch: skin.previewGradient,
        active: skinState.id === skin.id,
        keywords: [
          'theme',
          'skin',
          skin.id,
          skin.id.replace(/_/g, ' '),
          skin.name,
          skin.group,
          skin.isDark ? 'dark' : 'light',
          skin.isDark ? '深色' : '浅色',
          '皮肤',
          '主题',
        ],
        priority: skin.group === 'style' ? 18 : 6,
        execute: () => void selectSkin(skin.id),
      })
    }

    return items
  })

  const rankedResults = $derived.by(() => {
    const trimmed = query.trim()
    const dynamicItems: CommandItem[] = []

    if (trimmed) {
      dynamicItems.push({
        id: `search:jump:${trimmed}`,
        title: isZh ? `搜索歌曲：“${trimmed}”` : `Search songs for "${trimmed}"`,
        subtitle: isZh ? '跳转至搜索结果页查看全部曲目' : 'Jump to Search view for full results',
        group: 'search',
        icon: 'search',
        priority: 100,
        execute: () => void toOnlineSearch(trimmed),
      })

      liveTracks.forEach((track, idx) => {
        dynamicItems.push({
          id: `search:track:${track.id}:${idx}`,
          title: track.name,
          subtitle: `${track.singer || (isZh ? '未知歌手' : 'Unknown Artist')}${track.meta.albumName ? ` · ${track.meta.albumName}` : ''} · ${isZh ? '立即播放' : 'Play now'}`,
          group: 'search',
          icon: 'play',
          priority: 90 - idx,
          execute: () => void playList('cmdk:search', liveTracks, idx, true),
        })
      })
    }

    const matchedStatic = rankCommands(baseCommands, trimmed, { maxResults: trimmed ? 12 : 14 })
    const dynamicRanked = dynamicItems.map((item) => ({
      item,
      score: 10_000 + (item.priority ?? 0),
      titleIndices: [] as number[],
    }))

    // Put matched commands first when a command clearly matches; keep song search first for song/artist queries.
    return matchedStatic.length > 0 ? [...matchedStatic, ...dynamicRanked] : [...dynamicRanked, ...matchedStatic]
  })

  const groupedSections = $derived.by(() => {
    const byGroup = new Map<CommandGroup, Array<(typeof rankedResults)[number]>>()

    for (const entry of rankedResults) {
      const bucket = byGroup.get(entry.item.group)
      if (bucket) {
        bucket.push(entry)
      } else {
        byGroup.set(entry.item.group, [entry])
      }
    }

    const trimmed = query.trim()
    const defaultOrder: CommandGroup[] = ['playback', 'navigation', 'theme', 'search']
    let groupOrder: CommandGroup[]
    if (!trimmed) {
      groupOrder = defaultOrder
    } else {
      const nonSearchGroups = (['playback', 'navigation', 'theme'] as CommandGroup[])
        .filter((g) => (byGroup.get(g)?.length ?? 0) > 0)
        .sort((a, b) => (byGroup.get(b)?.[0]?.score ?? 0) - (byGroup.get(a)?.[0]?.score ?? 0))
      groupOrder = nonSearchGroups.length > 0 ? [...nonSearchGroups, 'search'] : ['search']
    }

    let cursor = 0
    const sections: Array<{
      group: CommandGroup
      label: string
      entries: Array<{ flatIndex: number; entry: (typeof rankedResults)[number] }>
    }> = []

    for (const group of groupOrder) {
      const rawEntries = byGroup.get(group)
      if (!rawEntries?.length) continue
      const entries = rawEntries.map((entry) => ({
        flatIndex: cursor++,
        entry,
      }))
      sections.push({
        group,
        label: groupLabels[group],
        entries,
      })
    }
    return sections
  })

  const flatEntries = $derived(groupedSections.flatMap((section) => section.entries.map((e) => e.entry)))

  $effect(() => {
    const total = flatEntries.length
    if (total === 0) {
      selectedIndex = -1
    } else if (selectedIndex < 0 || selectedIndex >= total) {
      selectedIndex = 0
    }
  })

  const scrollActiveIntoView = () => {
    void tick().then(() => {
      const activeEl = listEl?.querySelector<HTMLElement>('[aria-selected="true"]')
      activeEl?.scrollIntoView({ block: 'nearest' })
    })
  }

  const executeEntry = (index: number) => {
    const target = flatEntries[index]
    if (!target) return
    const action = target.item.execute
    closePalette(false)
    void action()
  }

  const handleGlobalKeydown = (event: KeyboardEvent) => {
    if (isCommandPaletteShortcut(event, { composing })) {
      event.preventDefault()
      event.stopPropagation()
      toggleCommandPalette()
      return
    }
    if (commandPaletteState.open && event.key === 'Escape' && !isImeComposing(event, composing)) {
      event.preventDefault()
      event.stopPropagation()
      closePalette(true)
    }
  }

  const handleInputKeydown = (event: KeyboardEvent) => {
    if (isImeComposing(event, composing)) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      selectedIndex = stepSelectionIndex(selectedIndex, 1, flatEntries.length)
      scrollActiveIntoView()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      selectedIndex = stepSelectionIndex(selectedIndex, -1, flatEntries.length)
      scrollActiveIntoView()
    } else if (event.key === 'Home') {
      if (!flatEntries.length) return
      event.preventDefault()
      selectedIndex = 0
      scrollActiveIntoView()
    } else if (event.key === 'End') {
      if (!flatEntries.length) return
      event.preventDefault()
      selectedIndex = flatEntries.length - 1
      scrollActiveIntoView()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (selectedIndex >= 0 && selectedIndex < flatEntries.length) {
        executeEntry(selectedIndex)
      }
    } else if (event.key === 'Escape') {
      event.preventDefault()
      closePalette(true)
    }
  }
</script>

<svelte:window onkeydown={handleGlobalKeydown} />

{#if commandPaletteState.open}
  <div class="cmdk-overlay" role="presentation">
    <button
      type="button"
      class="cmdk-backdrop"
      tabindex="-1"
      aria-label={isZh ? '关闭命令面板' : 'Close command palette'}
      onclick={() => closePalette(true)}
    ></button>

    <div
      class="cmdk-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={isZh ? '命令面板' : 'Command Palette'}
    >
      <div class="cmdk-header">
        <span class="cmdk-search-icon" aria-hidden="true">
          <SvgIcon name="search" />
        </span>
        <input
          bind:this={inputEl}
          type="text"
          class="cmdk-input"
          value={query}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={flatEntries.length > 0}
          aria-controls="cmdk-listbox"
          aria-activedescendant={selectedIndex >= 0 ? `cmdk-option-${selectedIndex}` : undefined}
          aria-label={isZh ? '命令面板输入' : 'Command Palette'}
          placeholder={isZh ? '输入命令、搜索歌曲、切换主题…' : 'Type a command, search songs, or switch themes…'}
          oncompositionstart={() => {
            composing = true
          }}
          oncompositionend={(event) => {
            composing = false
            query = event.currentTarget.value
            selectedIndex = 0
            runLiveTrackSearch(query)
          }}
          oninput={(event) => {
            query = event.currentTarget.value
            selectedIndex = 0
            if (!composing) runLiveTrackSearch(query)
          }}
          onkeydown={handleInputKeydown}
        />
        {#if liveSearching}
          <span class="cmdk-status" aria-live="polite">{isZh ? '检索中…' : 'Searching…'}</span>
        {/if}
        <kbd class="cmdk-kbd">Esc</kbd>
      </div>

      <div
        bind:this={listEl}
        id="cmdk-listbox"
        class="cmdk-list scroll"
        role="listbox"
        aria-label={isZh ? '可用命令' : 'Available commands'}
      >
        {#if groupedSections.length === 0}
          <div class="cmdk-empty">
            {isZh ? '没有匹配的命令' : 'No matching commands'}
          </div>
        {:else}
          {#each groupedSections as section (section.group)}
            <div class="cmdk-group" role="group" aria-label={section.label}>
              <div class="cmdk-group-title">{section.label}</div>
              {#each section.entries as { flatIndex, entry } (entry.item.id)}
                {@const isSelected = flatIndex === selectedIndex}
                {@const segments = highlightTextSegments(entry.item.title, entry.titleIndices)}
                <button
                  type="button"
                  id={`cmdk-option-${flatIndex}`}
                  role="option"
                  aria-selected={isSelected}
                  class="cmdk-item"
                  class:selected={isSelected}
                  tabindex="-1"
                  onpointermove={() => {
                    if (selectedIndex !== flatIndex) selectedIndex = flatIndex
                  }}
                  onclick={() => executeEntry(flatIndex)}
                >
                  <span class="cmdk-item-icon" aria-hidden="true">
                    {#if entry.item.swatch}
                      <span class="cmdk-swatch" style:background={entry.item.swatch}></span>
                    {:else if entry.item.icon}
                      <SvgIcon name={entry.item.icon} />
                    {:else}
                      <SvgIcon name="music" />
                    {/if}
                  </span>
                  <span class="cmdk-item-copy">
                    <span class="cmdk-item-title">
                      {#each segments as seg, segIdx (segIdx)}
                        {#if seg.highlighted}
                          <mark>{seg.text}</mark>
                        {:else}
                          {seg.text}
                        {/if}
                      {/each}
                    </span>
                    {#if entry.item.subtitle}
                      <span class="cmdk-item-sub">{entry.item.subtitle}</span>
                    {/if}
                  </span>
                  {#if entry.item.active}
                    <span class="cmdk-active-pill">{isZh ? '当前' : 'Active'}</span>
                  {/if}
                  {#if entry.item.shortcut}
                    <kbd class="cmdk-item-kbd">{entry.item.shortcut}</kbd>
                  {/if}
                </button>
              {/each}
            </div>
          {/each}
        {/if}
      </div>

      <footer class="cmdk-footer" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> {isZh ? '选择' : 'Navigate'}</span>
        <span><kbd>↵</kbd> {isZh ? '执行' : 'Run'}</span>
        <span><kbd>{modKeyLabel}</kbd> {isZh ? '唤出/收起' : 'Toggle'}</span>
      </footer>
    </div>
  </div>
{/if}

<style lang="less">
  .cmdk-overlay {
    position: fixed;
    inset: 0;
    z-index: 120;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: clamp(32px, 11vh, 112px) 16px 24px;
  }

  .cmdk-backdrop {
    position: fixed;
    inset: 0;
    z-index: 0;
    border: none;
    padding: 0;
    background: var(--journal-overlay-scrim);
    backdrop-filter: blur(4px);
    cursor: default;
  }

  .cmdk-dialog {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    width: min(620px, 100%);
    max-height: min(520px, calc(100vh - 80px));
    color: var(--journal-ink);
    background: color-mix(in srgb, var(--journal-modal-glass) 92%, var(--journal-paper));
    backdrop-filter: blur(18px);
    border: 1px solid var(--journal-line-strong);
    border-radius: var(--journal-radius-lg);
    box-shadow: var(--journal-shadow-lg);
    overflow: hidden;
    animation: cmdk-enter 0.14s ease-out;
  }

  @keyframes cmdk-enter {
    from {
      opacity: 0;
      transform: translateY(-6px) scale(0.985);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }

  .cmdk-header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--journal-line);
    background: var(--journal-surface);
  }

  .cmdk-search-icon {
    display: inline-flex;
    flex: none;
    color: var(--journal-accent);

    :global(svg) {
      width: 18px;
      height: 18px;
    }
  }

  .cmdk-input {
    flex: 1;
    min-width: 0;
    height: 30px;
    padding: 0;
    font-family: var(--journal-font-body);
    font-size: 15px;
    color: var(--journal-ink);
    caret-color: var(--journal-accent);
    background: transparent;
    border: none;
    outline: none;

    &::placeholder {
      color: var(--journal-muted);
    }
  }

  .cmdk-status {
    flex: none;
    font-size: 11.5px;
    color: var(--journal-muted);
  }

  .cmdk-kbd,
  .cmdk-item-kbd,
  .cmdk-footer kbd {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 20px;
    padding: 0 5px;
    font-family: var(--journal-mono);
    font-size: 11px;
    line-height: 1;
    color: var(--journal-muted);
    background: var(--journal-paper);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-xs);
  }

  .cmdk-list {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 6px;
  }

  .cmdk-empty {
    padding: 28px 16px;
    text-align: center;
    font-size: 13.5px;
    color: var(--journal-muted);
  }

  .cmdk-group {
    margin-bottom: 6px;

    &:last-child {
      margin-bottom: 0;
    }
  }

  .cmdk-group-title {
    padding: 6px 10px 4px;
    font-size: 11px;
    font-weight: 650;
    letter-spacing: 0.06em;
    color: var(--journal-muted);
  }

  .cmdk-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 8px 10px;
    text-align: left;
    color: var(--journal-ink);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--journal-radius-md);
    cursor: pointer;
    transition:
      background-color 0.1s ease,
      border-color 0.1s ease,
      color 0.1s ease;

    &.selected {
      background: var(--journal-wash);
      border-color: color-mix(in srgb, var(--journal-accent) 26%, var(--journal-line));
      color: var(--journal-ink);

      .cmdk-item-icon {
        color: var(--journal-accent);
      }
    }
  }

  .cmdk-item-icon {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    color: var(--journal-muted);
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);

    :global(svg) {
      width: 15px;
      height: 15px;
    }
  }

  .cmdk-swatch {
    display: block;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    border: 1px solid var(--journal-line-strong);
  }

  .cmdk-item-copy {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-width: 0;
    gap: 1px;
  }

  .cmdk-item-title {
    font-size: 13.5px;
    font-weight: 600;
    line-height: 1.3;
    .mixin-ellipsis-1();

    mark {
      color: var(--journal-accent);
      background: color-mix(in srgb, var(--journal-accent) 16%, transparent);
      border-radius: 2px;
      padding: 0 1px;
    }
  }

  .cmdk-item-sub {
    font-size: 12px;
    color: var(--journal-muted);
    line-height: 1.3;
    .mixin-ellipsis-1();
  }

  .cmdk-active-pill {
    flex: none;
    padding: 2px 7px;
    font-size: 11px;
    font-weight: 600;
    color: var(--journal-accent);
    background: var(--journal-wash-soft);
    border: 1px solid color-mix(in srgb, var(--journal-accent) 30%, var(--journal-line));
    border-radius: 999px;
  }

  .cmdk-footer {
    display: flex;
    flex: none;
    align-items: center;
    gap: 14px;
    padding: 8px 14px;
    font-size: 11.5px;
    color: var(--journal-muted);
    background: var(--journal-side);
    border-top: 1px solid var(--journal-line);

    span {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
  }

  @media (max-width: 768px) {
    .cmdk-overlay {
      padding: 16px 10px 16px;
    }

    .cmdk-dialog {
      max-height: calc(100dvh - 32px);
    }

    .cmdk-footer {
      display: none;
    }
  }
</style>
