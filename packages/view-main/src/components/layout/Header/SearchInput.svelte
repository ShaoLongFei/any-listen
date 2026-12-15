<script lang="ts">
  import SearchInput from '@/components/material/SearchInput.svelte'
  import { tipSearch as search } from '@/modules/resource/search/tip'
  import { getLocation, location, query } from '@/plugins/routes'
  import { debounce } from '@/shared'
  import { urlParamKeyMap, useOnlineResourceAvailable } from '@/views/Online/shared.svelte'
  import { workers } from '@/worker'
  import { onMount, untrack, type ComponentExports } from 'svelte'
  import { t } from '@/plugins/i18n'
  import { useCommands } from '@/modules/command/reactive.svelte'
  import { getLastUsedCommands, setLastUsedCommand } from '@/modules/app/store/action'
  import { back, toOnlineSearch } from '@/modules/resource/actions'
  import { executeCommand } from '@/modules/command/actions'
  import { commandEvent } from '@/modules/command/event'
  import { appEvent } from '@/modules/app/store/event'
  import { nextHistory, readHistory, writeHistory, removeHistoryItem } from '@/modules/resource/search/history'

  let onlineResourceAvailable = useOnlineResourceAvailable()

  let searchInput = $state<ComponentExports<typeof SearchInput> | null>(null)
  let currentText = ''
  let isCommandMode = false
  let submitted = false
  let history = $state<string[]>(readHistory())

  const remember = (value: string) => {
    const next = nextHistory(history, value)
    history = next
    writeHistory(next)
  }

  const commands = useCommands()

  const getCommandList = async (command: string) => {
    let cmds = [...commands.val]
    const lastUsedCommands = getLastUsedCommands()
    if (lastUsedCommands.length) {
      const newCommands: AnyListen.Extension.Command[] = []
      for (let i = cmds.length - 1; i >= 0; i--) {
        const cmd = cmds[i]
        const idx = lastUsedCommands.indexOf(cmd.fullCommand)
        if (idx !== -1) {
          cmds.splice(i, 1)
          newCommands[idx] = cmd
        }
      }
      cmds = newCommands.filter((c) => c).concat(cmds)
    }
    return workers.main.searchCommand(cmds, command)
  }
  const handleTipSearch = debounce(async (text: string) => {
    if (submitted) return
    if (onlineResourceAvailable.val) {
      if (!text) {
        isCommandMode = false
        searchInput?.setList([])
        return
      }
    } else if (!currentText.startsWith('>')) {
      text = `> ${text}`
      currentText = text
    }

    if (currentText.startsWith('>')) {
      isCommandMode ||= true
      const command = currentText.slice(1).trim()
      void getCommandList(command).then((list) => {
        if (!currentText.startsWith('>') || currentText != text || submitted) return
        searchInput?.setList(
          list.map((item) => ({ title: item.name, desc: item.description, label: item.command, id: item.fullCommand }))
        )
      })
      return
    }

    isCommandMode &&= false
    void search(text).then((list) => {
      if (!currentText || currentText != text || submitted) return
      searchInput?.setList(list.map((item) => ({ title: item, id: item })))
    })
  }, 50)
  const tipSearch = (text: string) => {
    currentText = text
    isCommandMode = !onlineResourceAvailable.val || text.startsWith('>')
    searchInput?.setList([])
    submitted = false
    handleTipSearch(text)
  }

  const handleSubmit = (text: string) => {
    if (!onlineResourceAvailable.val) return
    submitted = true
    text = text.trim()
    currentText = text
    const command = text.startsWith('>')
    if (command) {
      text = text.slice(1).trim()
      searchInput?.setList([])
    }
    if (!text && getLocation().query[urlParamKeyMap.type] != 'search') {
      currentText = ''
      searchInput?.setText('')
      searchInput?.setList([])
      return
    }
    if (text && !command) remember(text)
    void toOnlineSearch(text)
  }

  const handleListClick = (index: number, text: string) => {
    submitted = true
    if (isCommandMode) {
      const command = text
      void executeCommand(command)
      setLastUsedCommand(command)
      currentText = ''
      if (onlineResourceAvailable.val) {
        isCommandMode = false
        searchInput?.setList([])
      }
      searchInput?.setText('')
      return
    }
    remember(text)
    void toOnlineSearch(text)
  }

  $effect(() => {
    if ($query[urlParamKeyMap.type] != 'search' || !$query[urlParamKeyMap.queryType]) return
    currentText = $query[urlParamKeyMap.query] || ''
    untrack(() => {
      searchInput?.setText(currentText)
      if (!currentText) searchInput?.setList([])
    })
  })

  $effect(() => {
    if (onlineResourceAvailable.val) {
      searchInput?.setList([])
      isCommandMode &&= false
      return
    }
    untrack(() => {
      isCommandMode ||= true
      const command = currentText.slice(1).trim()
      void getCommandList(command).then((list) => {
        if (onlineResourceAvailable.val) return
        searchInput?.setList(
          list.map((item) => ({ title: item.name, desc: item.description, label: item.command, id: item.fullCommand }))
        )
      })
    })
  })

  onMount(() => {
    const unseb = commandEvent.register('run', async () => {
      searchInput?.focus()
      searchInput?.setText('> ')
      tipSearch('>')
    })
    const unseb2 = commandEvent.register('focusSearchInput', async () => {
      searchInput?.focus()
    })
    const unseb3 = appEvent.on('localeChanged', () => {
      if (currentText.startsWith('>')) handleTipSearch(currentText)
    })
    return () => {
      unseb()
      unseb2()
      unseb3()
    }
  })
</script>

{#if onlineResourceAvailable.val}
  <button
    type="button"
    class="back no-drag"
    aria-label={$t('btn_back')}
    title={$t('btn_back')}
    disabled={$location === '/'}
    onclick={back}
  >
    <svg width="17" height="17" aria-hidden="true" viewBox="0 0 24 24"><use href="#icon-back" /></svg>
  </button>
{/if}
<SearchInput
  placeholder={$t('search.placeholder')}
  bind:this={searchInput}
  oninput={(text) => tipSearch(text.trim())}
  onsubmit={handleSubmit}
  onlistclick={handleListClick}
  history={onlineResourceAvailable.val ? history : []}
  onhistoryremove={(value) => {
    history = removeHistoryItem(history, value)
    writeHistory(history)
  }}
  onhistoryclear={() => {
    history = []
    writeHistory(history)
  }}
/>

<style>
  .back {
    display: grid;
    flex: none;
    place-items: center;
    width: 34px;
    height: 34px;
    border: 1px solid var(--journal-line);
    border-radius: 50%;
    color: var(--journal-ink);
    cursor: pointer;
    background: var(--journal-surface);
    transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
  }
  .back:active:not(:disabled) {
    background: var(--journal-wash);
  }
  .back:disabled {
    opacity: 0.42;
    cursor: default;
  }
  .back:hover:not(:disabled) {
    color: var(--journal-accent);
    background: var(--journal-wash-soft);
    border-color: var(--journal-line-strong);
  }
  .back:focus-visible {
    outline: 2px solid var(--journal-focus);
    outline-offset: 2px;
  }
</style>
