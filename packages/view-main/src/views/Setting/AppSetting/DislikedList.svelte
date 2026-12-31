<script lang="ts">
  import { t } from '@/plugins/i18n'
  import TitleContent from '../components/TitleContent.svelte'
  import Textarea from '@/components/base/Textarea.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { useDislikeListRuleCount } from '@/modules/dislikeList/reactive.svelte'
  import Modal from '@/components/material/Modal.svelte'
  import { dislikeListState } from '@/modules/dislikeList/store/state'
  import { overwirteInfo } from '@/modules/dislikeList/actions'

  let dislikedCount = useDislikeListRuleCount()

  let visible = $state(false)
  let rules = $state('')

  const handleShow = async () => {
    rules = dislikeListState.rules.length ? `${dislikeListState.rules}\n` : dislikeListState.rules
    visible = true
  }
  const handleSave = async () => {
    if (rules.trim() != dislikeListState.rules.trim()) {
      await overwirteInfo(rules)
    }
    visible = false
  }
</script>

<TitleContent name={$t('settings.other.dislike_list')}>
  <div class="dislike-card">
    <div class="metric">
      <span class="label">{$t('settings.other.dislike_list_count')}</span>
      <strong class="value">{dislikedCount.val}</strong>
    </div>
    <Btn min onclick={handleShow}>
      {$t('settings.other.dislike_list_manage')}
    </Btn>
  </div>
  <Modal bind:visible teleport="#root" height="76%" width="min(560px, 92vw)" bgclose={false}>
    <div class="main">
      <h2>{$t('settings.other.dislike_list_title')}</h2>
      <div class="content">
        <Textarea
          id="settings.other.dislike_list_input"
          value={rules}
          onchange={(val) => {
            rules = val
          }}
          placeholder={$t('settings.other.dislike_list_input_tip')}
        />
      </div>
    </div>
    <div class="footer">
      <div class="tips">{$t('settings.other.dislike_list_tips')}</div>
      <div class="footer-btns">
        <Btn onclick={() => (visible = false)}>{$t('btn_cancel')}</Btn>
        <Btn variant="primary" onclick={handleSave}>{$t('settings.other.dislike_list_save_btn')}</Btn>
      </div>
    </div>
  </Modal>
</TitleContent>

<style lang="less">
  .dislike-card {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    padding: 14px 18px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-sm);
  }

  .metric {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 13px;
  }

  .label {
    color: var(--journal-muted);
  }

  .value {
    font-weight: 600;
    color: var(--journal-ink);
    font-variant-numeric: tabular-nums;
  }

  .main {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-height: 0;

    h2 {
      margin: 0;
      padding: 16px 20px 12px;
      font-family: var(--journal-serif);
      font-size: 17px;
      font-weight: 700;
      color: var(--journal-ink);
      border-bottom: 1px solid var(--journal-line);
    }
  }

  .content {
    display: flex;
    flex: auto;
    min-height: 0;
    padding: 14px 20px;

    :global(textarea) {
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      resize: none;
    }
  }

  .footer {
    display: flex;
    flex: none;
    flex-flow: row wrap;
    gap: 12px;
    align-items: center;
    justify-content: space-between;
    padding: 12px 20px 16px;
    border-top: 1px solid var(--journal-line);
  }

  .footer-btns {
    display: flex;
    flex: none;
    gap: 8px;
    margin-left: auto;
  }

  .tips {
    flex: 1 1 200px;
    font-size: 12px;
    line-height: 1.45;
    color: var(--journal-muted);
    white-space: pre-wrap;
  }
</style>
