<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import VirtualizedList from '@/components/base/VirtualizedList.svelte'
  import Modal from '@/components/material/Modal.svelte'
  import { useListItemHeight } from '@/modules/app/reactive.svelte'
  import { useCommands } from '@/modules/command/reactive.svelte'
  import { t } from '@/plugins/i18n'
  import ListItem from './ListItem.svelte'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let selectedCommand = $state('')
  let promise: ((result: string | null) => void) | null = null
  const commands = useCommands(true)
  const listItemHeight = useListItemHeight(2.9)

  const close = () => {
    visible = false
    promise?.(null)
  }

  const confirm = () => {
    if (!selectedCommand) return
    visible = false
    promise?.(selectedCommand)
  }

  const pick = (command: string) => {
    selectedCommand = command
  }

  const afterLeave = () => {
    onafterleave?.()
  }

  export const show = async (_selectedCommand: string) => {
    selectedCommand = _selectedCommand
    visible = true
    return new Promise<string | null>((resolve) => {
      promise = resolve
    })
  }

  export const hide = () => {
    close()
  }
</script>

<Modal bind:visible teleport="#root" width="min(620px, 92vw)" minheight="20rem" bgclose={false} onafterleave={afterLeave} onclose={close}>
  <div class="header">
    <h2>{$t('settings.hotkey.command')}</h2>
  </div>
  <div class="main">
    <VirtualizedList
      list={commands.val}
      keyname="fullCommand"
      containerclass="list"
      itemheight={listItemHeight.val}
      contain="content"
      scrollbaroffset="2px"
    >
      {#snippet row(command)}
        <ListItem {command} active={selectedCommand === command.fullCommand} onpick={pick} />
      {/snippet}
    </VirtualizedList>
  </div>
  <div class="footer">
    <Btn onclick={close}>{$t('btn_cancel')}</Btn>
    <Btn variant="primary" disabled={!selectedCommand} onclick={confirm}>{$t('btn_confirm')}</Btn>
  </div>
</Modal>

<style lang="less">
  .header {
    flex: none;
    padding: 16px 20px 12px;
    border-bottom: 1px solid var(--journal-line);
    h2 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: 16px;
      font-weight: 700;
      color: var(--journal-ink);
    }
  }
  .main {
    display: flex;
    flex: auto;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    padding: 10px 16px 0;

    :global(.list) {
      width: 100%;
      min-width: 0;
      min-height: 220px;
      font-size: 13px;
    }
  }
  .footer {
    display: flex;
    gap: 10px;
    justify-content: flex-end;
    padding: 12px 20px 16px;
    border-top: 1px solid var(--journal-line);
    :global(button) {
      min-width: 72px;
    }
  }
</style>
