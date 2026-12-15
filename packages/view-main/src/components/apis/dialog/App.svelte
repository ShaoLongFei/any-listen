<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { extensionList } from '@/modules/extension/reactive.svelte'
  import { extI18n } from '@/modules/extension/i18n'
  import { openUrl } from '@/shared/ipc/app'
  import { isUrl } from '@/shared'
  import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let select = $state(false)
  let message = $state<[string, string]>(['', ''])
  let buttons = $state<readonly AnyListen.IPCCommon.MessageButton[]>([])
  let extId = $state('')
  let promise: [(result: number) => void, (error: Error) => void] | null = null
  let extensionName = $derived.by(() => {
    if (!extId) return ''
    const ext = $extensionList.find((ext) => ext.id === extId)
    return ext ? extI18n.t(extId, ext.name) : extId.replace(/^internal\./, '')
  })

  const closeModal = () => {
    visible = false
  }

  const handleComfirm = (btn: AnyListen.IPCCommon.MessageButton) => {
    if (btn.link && isUrl(btn.link)) {
      void openUrl(btn.link)
    }
    promise?.[0](buttons.indexOf(btn))
    closeModal()
  }

  const handleAfterLeave = () => {
    onafterleave?.()
  }
  export const show = async (
    _extId: string,
    _buttons: readonly AnyListen.IPCCommon.MessageButton[],
    _title?: string,
    _message?: string,
    _select?: boolean
  ) => {
    extId = _extId
    message = [_title ?? '', _message ?? '']
    buttons = _buttons
    select = _select ?? false
    visible = true
    return new Promise<number>((resolve, reject) => {
      promise = [resolve, reject]
    })
  }
  export const hide = () => {
    visible = false
    promise?.[1](new Error(CANCELED_ERROR_MSG))
  }

  // $effect(() => {
  //   if (!visible) return
  // })
</script>

<Modal
  bind:visible
  teleport="#root"
  minheight="8.75rem"
  bgclose={false}
  closebtn={false}
  title={extensionName}
  onafterleave={handleAfterLeave}
>
  <div class="main" class:select>
    {#if message[0]}
      <h3>{message[0]}</h3>
    {/if}
    {message[1]}
  </div>
  <div class="footer">
    {#each buttons as btn, idx}
      <Btn
        variant={buttons.length > 1 && idx === buttons.length - 1 ? 'primary' : 'secondary'}
        onclick={() => {
          handleComfirm(btn)
        }}
        >{btn.text}
      </Btn>
    {/each}
  </div>
</Modal>

<style lang="less">
  .main {
    flex: auto;
    min-width: 320px;
    min-height: 48px;
    padding: 18px 20px 14px;
    font-size: 14px;
    line-height: 1.58;
    color: var(--journal-ink);
    white-space: pre-line;
    &.select {
      user-select: text;
    }

    h3 {
      margin-bottom: 8px;
      font-size: 15px;
      font-weight: 600;
      color: var(--journal-ink);
    }
  }

  .footer {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 10px;
    justify-content: flex-end;
    padding: 12px 20px 16px;
    border-top: 1px solid var(--journal-line);

    :global(.btn) {
      min-width: 76px;
    }
  }
</style>
