<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import Checkbox from '@/components/base/Checkbox.svelte'
  import { t } from '@/plugins/i18n'
  import { CANCELED_ERROR_MSG } from '@any-listen/common/constants'

  let {
    onafterleave,
  }: {
    onafterleave: () => void
  } = $props()

  let visible = $state(false)
  let currentType = $state<'list' | 'dislike'>('list')
  let isOverwrite = $state(false)
  let hideRemoteOverwriteOption = $state(false)
  let promise: [(result: AnyListen.List.MergeMode | AnyListen.Dislike.MergeMode) => void, (error: Error) => void] | null = null

  const closeModal = () => {
    visible = false
  }

  const handleAfterLeave = () => {
    onafterleave?.()
  }

  const cancelPending = () => {
    const currentPromise = promise
    promise = null
    currentPromise?.[1](new Error(CANCELED_ERROR_MSG))
  }

  const resolvePending = (mode: AnyListen.List.MergeMode | AnyListen.Dislike.MergeMode) => {
    const currentPromise = promise
    promise = null
    currentPromise?.[0](mode)
  }

  const handleSelectMode = (mode: AnyListen.List.MergeMode | AnyListen.Dislike.MergeMode) => {
    let selectedMode = mode
    if (currentType == 'list' && selectedMode.startsWith('overwrite') && isOverwrite) {
      selectedMode = `${selectedMode}_full` as AnyListen.List.MergeMode
    }
    resolvePending(selectedMode)
    closeModal()
  }

  export const show = async (syncType: 'list' | 'dislike', _hideRemoteOverwriteOption = false) => {
    currentType = syncType
    hideRemoteOverwriteOption = _hideRemoteOverwriteOption
    isOverwrite = false
    visible = true
    return new Promise<AnyListen.List.MergeMode | AnyListen.Dislike.MergeMode>((resolve, reject) => {
      promise = [resolve, reject]
    })
  }

  export const hide = () => {
    closeModal()
    cancelPending()
  }
</script>

<Modal
  bind:visible
  teleport="#root"
  minheight="0"
  width="min(600px, 92vw)"
  bgclose={false}
  closebtn={false}
  keyclose={false}
  onafterleave={handleAfterLeave}
>
  <main class="main">
    <h2>{currentType == 'list' ? $t('sync.list_title') : $t('sync.dislike_title')}</h2>
    <div class="scroll content">
      <section class="option-card">
        <div class="label">{$t('sync.merge_label')}</div>
        <div class="btns">
          <Btn variant="primary" onclick={() => handleSelectMode('merge_local_remote')}>{$t('sync.merge_btn_local_remote')}</Btn>
          <Btn onclick={() => handleSelectMode('merge_remote_local')}>{$t('sync.merge_btn_remote_local')}</Btn>
        </div>
      </section>

      <section class="option-card danger-card">
        <div class="label">{$t('sync.overwrite_label')}</div>
        <div class="btns">
          {#if currentType == 'dislike' || !hideRemoteOverwriteOption}
            <Btn variant="danger" onclick={() => handleSelectMode('overwrite_local_remote')}>
              {$t('sync.overwrite_btn_local_remote')}
            </Btn>
          {/if}
          <Btn variant="danger" onclick={() => handleSelectMode('overwrite_remote_local')}>
            {$t('sync.overwrite_btn_remote_local')}
          </Btn>
        </div>
        {#if currentType == 'list'}
          <div class="overwrite-toggle">
            <Checkbox
              id="sync_mode_modal_isOverwrite"
              checked={isOverwrite}
              onchange={(checked) => {
                isOverwrite = checked
              }}
              label={$t('sync.overwrite')}
            />
          </div>
        {/if}
      </section>

      <section class="option-card">
        <div class="label">{$t('sync.other_label')}</div>
        <div class="btns">
          <Btn onclick={() => handleSelectMode('cancel')}>{$t('sync.overwrite_btn_cancel')}</Btn>
        </div>
      </section>

      <div class="tips-box">
        <section class="tip-group">
          <h3 class="title">{$t('sync.merge_tip')}</h3>
          <p class="tip">{currentType == 'list' ? $t('sync.list_merge_tip_desc') : $t('sync.dislike_merge_tip_desc')}</p>
        </section>
        <section class="tip-group">
          <h3 class="title">{$t('sync.overwrite_tip')}</h3>
          <p class="tip">{currentType == 'list' ? $t('sync.list_overwrite_tip_desc') : $t('sync.dislike_overwrite_tip_desc')}</p>
        </section>
        <section class="tip-group">
          <h3 class="title">{$t('sync.other_tip')}</h3>
          <p class="tip">{currentType == 'list' ? $t('sync.list_other_tip_desc') : $t('sync.dislike_other_tip_desc')}</p>
        </section>
      </div>
    </div>
  </main>
</Modal>

<style lang="less">
  .main {
    display: flex;
    flex-flow: column nowrap;
    min-height: 0;
    padding: 18px 20px;

    h2 {
      margin: 0 0 14px;
      padding-bottom: 12px;
      font-family: var(--journal-serif);
      font-size: 17px;
      font-weight: 700;
      color: var(--journal-ink);
      border-bottom: 1px solid var(--journal-line);
    }
  }

  .content {
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    gap: 12px;
    overflow: auto;
  }

  .option-card {
    display: flex;
    flex-flow: column nowrap;
    gap: 8px;
    padding: 12px 14px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);

    &.danger-card {
      border-color: color-mix(in srgb, var(--journal-danger) 30%, var(--journal-line));
    }
  }

  .label {
    font-size: 13px;
    font-weight: 600;
    color: var(--journal-ink);
  }

  .btns {
    display: flex;
    flex-flow: row wrap;
    gap: 10px;
    align-items: center;
  }

  .overwrite-toggle {
    padding-top: 4px;
  }

  .tips-box {
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
    padding: 10px 12px;
    background-color: var(--journal-paper);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
  }

  .tip-group {
    display: flex;
    flex-flow: row nowrap;
    gap: 6px;
    font-size: 12px;
    line-height: 1.5;

    .title {
      flex: none;
      margin: 0;
      font-size: 12px;
      font-weight: 600;
      color: var(--journal-ink);
      white-space: nowrap;
    }

    .tip {
      margin: 0;
      color: var(--journal-muted);
    }
  }
</style>
