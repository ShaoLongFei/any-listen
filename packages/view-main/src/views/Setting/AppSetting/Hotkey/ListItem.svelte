<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { t } from '@/plugins/i18n'

  let {
    name,
    description,
    keyText,
    error,
    onedit,
    onremove,
  }: {
    name?: string
    description?: string
    keyText: string
    error?: boolean
    onedit: () => void
    onremove: () => void
  } = $props()
</script>

<div class="item">
  <div class="command">
    {#if name}
      <p class="name" title={description}>{name}</p>
    {:else}
      <p class="name error" title={description}>{$t('settings.hotkey.not_exist')}</p>
    {/if}
    {#if error}
      <p class="status">{$t('settings.hotkey.registration_failed')}</p>
    {/if}
  </div>
  <kbd>{keyText}</kbd>
  <div class="right">
    <Btn aria-label={$t('settings.hotkey.edit')} icon variant="ghost" onclick={onedit}>
      <SvgIcon name="edit" />
    </Btn>
    <Btn aria-label={$t('settings.hotkey.remove')} icon variant="ghost" onclick={onremove}>
      <SvgIcon name="multiply" />
    </Btn>
  </div>
</div>

<style lang="less">
  .item {
    display: flex;
    flex-flow: row wrap;
    gap: 8px 12px;
    align-items: center;
    min-width: 0;
    max-width: 560px;
    padding: 8px 10px 8px 12px;
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .command {
    display: flex;
    flex: 1 1 160px;
    flex-direction: column;
    gap: 2px;
    min-width: 0;

    .name {
      margin: 0;
      font-size: 13.5px;
      color: var(--journal-ink);
      .mixin-ellipsis-1();
      &.error {
        color: var(--journal-danger);
      }
    }
  }

  kbd {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    min-width: 96px;
    max-width: 180px;
    min-height: 28px;
    padding: 2px 10px;
    overflow: hidden;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    color: var(--journal-ink);
    text-overflow: ellipsis;
    white-space: nowrap;
    background: var(--journal-paper);
    border: 1px solid var(--journal-line-strong);
    border-radius: var(--journal-radius-sm);
  }

  .right {
    display: flex;
    flex: none;
    gap: 2px;
  }

  .status {
    margin: 0;
    font-size: 12px;
    color: var(--journal-danger);
  }
</style>
