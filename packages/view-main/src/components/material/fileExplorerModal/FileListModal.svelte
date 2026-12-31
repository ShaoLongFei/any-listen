<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import VirtualizedList from '@/components/base/VirtualizedList.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import Input from '@/components/base/Input.svelte'
  import { useListItemHeight } from '@/modules/app/reactive.svelte'
  import { onMount, tick, type ComponentExports, type Snippet } from 'svelte'
  import { formatPath, getParentDir, type File, type FileExplorerOptions } from './shared'
  import { MEDIA_FILE_TYPES } from '@any-listen/common/constants'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { keyboardEvent } from '@/modules/hotkey/keyboard'
  import { t } from '@/plugins/i18n'

  let {
    currentDir = $bindable(),
    list = $bindable(),
    errorMessage = $bindable(),
    onafterleave,
    onclose,
    footerleft,
    footerright,
    listitem,
  }: {
    currentDir: string
    list: File[]
    errorMessage: string
    onafterleave: () => void
    onclose: () => void
    footerleft?: Snippet
    footerright?: Snippet
    listitem: Snippet<[file: File, index: number, picStyle: string]>
  } = $props()

  const listItemHeight = useListItemHeight(2.6)
  const picStyle = $derived(`height:${listItemHeight.val * 0.56}px;width:${listItemHeight.val * 0.56}px;`)
  let virtualizedList = $state<ComponentExports<typeof VirtualizedList<File>> | null>(null)

  $effect(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    list
    void tick().then(() => {
      virtualizedList?.getListEl().focus()
    })
  })

  onMount(() => {
    const unsub = keyboardEvent.on('backspace_down', (event) => {
      if (event.inputing) return
      event.event?.preventDefault()
      if (event.event?.repeat) return
      void options.onReadRootDir().then(async (files) => {
        return gotoDir(getParentDir(currentDir, files))
      })
    })
    const unsub2 = keyboardEvent.on('f5_down', (event) => {
      event.event?.preventDefault()
      if (event.event?.repeat) return
      void gotoDir(currentDir)
    })

    return () => {
      unsub()
      unsub2()
    }
  })

  interface Options {
    title: FileExplorerOptions['title']
    modalTitle?: FileExplorerOptions['modalTitle']
    defaultPath?: FileExplorerOptions['defaultPath']
    onReadDir: FileExplorerOptions['onReadDir']
    onReadRootDir: FileExplorerOptions['onReadRootDir']
  }
  let visible = $state(false)
  let options = $state.raw<Options>({
    title: '',
    onReadDir: async () => [],
    onReadRootDir: async () => [],
  })
  let dirInputValue = $state('')

  export const gotoDir = async (path?: string, refresh?: boolean) => {
    errorMessage = ''
    if (path) {
      path = formatPath(path)
      currentDir = path
      dirInputValue = path
      list = await options
        .onReadDir(path, refresh)
        .then((files) => {
          return files.map((file) => {
            return {
              ...file,
              id: `${file.name}_${file.isFile}`,
              musicFile:
                file.isFile &&
                MEDIA_FILE_TYPES.includes(
                  file.name.substring(file.name.lastIndexOf('.') + 1).toLowerCase() as (typeof MEDIA_FILE_TYPES)[number]
                ),
            }
          })
        })
        .catch((e: Error) => {
          console.error(e)
          errorMessage = e.message
          return []
        })
    } else {
      const rootPath = await options
        .onReadRootDir(refresh)
        .then((files) => {
          return files.map((file) => {
            return {
              ...file,
              id: `${file.name}_${file.isFile}`,
              musicFile: false,
            }
          })
        })
        .catch((e: Error) => {
          console.error(e)
          errorMessage = e.message
          return []
        })
      currentDir = ''
      dirInputValue = ''
      list = rootPath
    }
    const dirs: File[] = []
    const files: File[] = []
    for (const file of list) {
      if (file.isFile) {
        files.push(file)
      } else {
        dirs.push(file)
      }
    }
    list = [...dirs, ...files]
  }

  export const getListEl = () => {
    return virtualizedList?.getListEl()
  }
  export const close = () => {
    visible = false
  }
  export const show = async (opts: Options) => {
    options = opts
    void gotoDir(options.defaultPath)
    visible = true
  }
</script>

<Modal
  bind:visible
  teleport="#root"
  bgclose={false}
  title={options.modalTitle}
  {onafterleave}
  width="min(720px, 92vw)"
  maxheight="82%"
  {onclose}
>
  <div class="explorer-header">
    <h2>{options.title}</h2>
    <div class="path-bar">
      <Btn
        icon
        onclick={() => {
          void gotoDir()
        }}
        aria-label={$t('file_explorer.home')}
      >
        <SvgIcon name="home" />
      </Btn>
      <Btn
        icon
        onclick={() => {
          void options.onReadRootDir().then(async (files) => {
            return gotoDir(getParentDir(currentDir, files))
          })
        }}
        aria-label={$t('file_explorer.up')}
      >
        <SvgIcon name="back" />
      </Btn>
      <Input
        bind:value={dirInputValue}
        autoflex
        onkeydown={(event) => {
          if (event.key === 'Enter') {
            void gotoDir(dirInputValue.trim())
          }
        }}
      />
      <Btn
        icon
        onclick={() => {
          void gotoDir(currentDir, true)
        }}
        aria-label={$t('file_explorer.refresh')}
      >
        <SvgIcon name="reset" />
      </Btn>
    </div>
  </div>
  <div class="explorer-main">
    <VirtualizedList
      {list}
      keyname="id"
      itemheight={listItemHeight.val}
      bind:this={virtualizedList}
      contain="content"
      containerclass="list"
      scrollbaroffset="2px"
    >
      {#snippet row(file, index)}
        {@render listitem(file, index, picStyle)}
      {/snippet}
    </VirtualizedList>
    {#if errorMessage}
      <div class="error-view">
        <p class="error-msg">{errorMessage}</p>
        <Btn min onclick={() => gotoDir(currentDir, true)}>{$t('file_explorer.retry')}</Btn>
      </div>
    {/if}
  </div>
  <div class="explorer-footer">
    <div class="left">
      {#if footerleft}
        {@render footerleft()}
      {/if}
    </div>
    <div class="right">
      {#if footerright}
        {@render footerright()}
      {/if}
    </div>
  </div>
</Modal>

<style lang="less">
  .explorer-header {
    display: flex;
    flex: none;
    flex-flow: column nowrap;
    gap: 10px;
    padding: 16px 18px 12px;
    border-bottom: 1px solid var(--journal-line);

    h2 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: 16px;
      font-weight: 700;
      color: var(--journal-ink);
      word-break: break-word;
    }
  }

  .path-bar {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .explorer-main {
    position: relative;
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    min-width: 0;
    min-height: 220px;
    margin: 12px 18px 0;
    overflow: hidden;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);

    :global(.list) {
      width: 100%;
      min-width: 0;
      min-height: 220px;
      font-size: 13px;
    }
  }

  .error-view {
    position: absolute;
    inset: 0;
    display: flex;
    flex-flow: column nowrap;
    gap: 12px;
    align-items: center;
    justify-content: center;
    padding: 20px;
    text-align: center;
    background-color: var(--journal-surface);
  }

  .error-msg {
    margin: 0;
    font-size: 13.5px;
    color: var(--journal-danger);
    word-break: break-word;
  }

  .explorer-footer {
    display: flex;
    flex: none;
    flex-flow: row wrap;
    gap: 12px 16px;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px 16px;
    margin-top: 12px;
    border-top: 1px solid var(--journal-line);

    .left {
      display: flex;
      flex: 1 1 200px;
      flex-flow: row wrap;
      gap: 8px 10px;
      align-items: center;
      min-width: 0;
    }

    .right {
      display: flex;
      flex: none;
      flex-flow: row nowrap;
      gap: 8px;
      margin-left: auto;
    }

    :global(.btn) {
      min-width: 72px;
    }
  }
</style>
