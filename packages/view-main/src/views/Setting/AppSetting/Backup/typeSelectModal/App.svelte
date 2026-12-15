<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { t } from '@/plugins/i18n'
  import Checkbox from '@/components/base/Checkbox.svelte'
  import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let mode = $state<'export' | 'import'>('export')
  let availableTypes = $state<AnyListen.BackupType[]>(['songlist', 'settings'])
  let selectedTypes = $state<AnyListen.BackupType[]>(['songlist'])
  let promise: [(result: AnyListen.BackupType[]) => void, (error: Error) => void] | null = null

  const closeModal = () => {
    visible = false
  }

  const handleComfirm = () => {
    promise?.[0]([...selectedTypes])
    closeModal()
  }

  const handleSonglistChange = (checked: boolean) => {
    if (checked) {
      if (!selectedTypes.includes('songlist')) selectedTypes = [...selectedTypes, 'songlist']
      return
    }
    selectedTypes = selectedTypes.filter((type) => type != 'songlist')
  }

  const handleAfterLeave = () => {
    onafterleave?.()
  }

  export const show = async (_mode: 'export' | 'import' = 'export', _availableTypes?: AnyListen.BackupType[]) => {
    mode = _mode
    availableTypes = _availableTypes?.length ? [..._availableTypes] : ['songlist', 'settings']
    selectedTypes = availableTypes.includes('songlist') ? ['songlist'] : []
    visible = true
    return new Promise<AnyListen.BackupType[]>((resolve, reject) => {
      promise = [resolve, reject]
    })
  }

  export const hide = () => {
    closeModal()
    promise?.[1](new Error(CANCELED_ERROR_MSG))
  }

  let disabledConfirm = $derived(!selectedTypes.length)
</script>

<Modal bind:visible teleport="#root" minheight="0" width="min(420px, 90vw)" bgclose={false} onclose={hide} onafterleave={handleAfterLeave}>
  <div class="main">
    <h3 class="title">{mode == 'export' ? $t('settings.backup.export_type_title') : $t('settings.backup.import_type_title')}</h3>
    <ul class="type-list">
      {#if availableTypes.includes('songlist')}
        <li class="type-item">
          <Checkbox
            id="backup_type_songlist"
            checked={selectedTypes.includes('songlist')}
            onchange={handleSonglistChange}
            label={$t('settings.backup.list')}
          />
        </li>
      {/if}
      {#if availableTypes.includes('settings')}
        <li class="type-item">
          <Checkbox id="backup_type_settings" checked={false} disabled onchange={() => {}} label={$t('setting')} />
          <p class="tip">{$t('settings.backup.setting_disabled_tip')}</p>
        </li>
      {/if}
    </ul>
  </div>
  <div class="footer">
    <Btn onclick={hide}>{$t('btn_cancel')}</Btn>
    <Btn variant="primary" disabled={disabledConfirm} onclick={handleComfirm}>{$t('btn_confirm')}</Btn>
  </div>
</Modal>

<style lang="less">
  .main {
    flex: auto;
    padding: 18px 20px 14px;
  }

  .title {
    margin: 0 0 14px;
    font-family: var(--journal-serif);
    font-size: 16px;
    font-weight: 700;
    color: var(--journal-ink);
  }

  .type-list {
    display: flex;
    flex-flow: column nowrap;
    gap: 12px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .type-item {
    display: flex;
    flex-flow: column nowrap;
    gap: 4px;
  }

  .tip {
    margin: 0;
    padding-left: 24px;
    font-size: 12px;
    line-height: 1.45;
    color: var(--journal-muted);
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
      min-width: 72px;
    }
  }
</style>
