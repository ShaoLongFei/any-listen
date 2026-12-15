<script lang="ts">
  import Checkbox from '@/components/base/Checkbox.svelte'
  import TitleContent from './TitleContent.svelte'
  import Btn from '@/components/base/Btn.svelte'
  import { t } from '@/plugins/i18n'
  import { executeCommand } from '@/modules/command/actions'

  let {
    item,
    onchange,
    onremove,
  }: {
    item: AnyListen.Extension.FormConfigValue<
      AnyListen.Extension.FormConfigCheckbox | AnyListen.Extension.FormConfigCheckboxMultiple
    >
    multiple?: boolean
    onchange: (value: string, checked: boolean) => void
    onremove: (value: string) => Promise<void>
  } = $props()

  let maxReached = $derived(
    item.type == 'configCheckboxMultiple' && item.max != null && item.value != null && item.value.length >= item.max
  )
</script>

{#snippet CheckBoxItem(
  checkboxItem: AnyListen.Extension.ConfigEnum,
  removeable: boolean,
  checked: boolean,
  onchange: (checked: boolean) => void
)}
  <div class="config-option-row" class:checked>
    <div class="config-option-main">
      <Checkbox
        label={checkboxItem.name}
        id={`extenstion_${item.type}_${item.field}_${checkboxItem.value}`}
        {checked}
        {onchange}
        disabled={!checked && maxReached}
      />
      {#if checkboxItem.description}
        <p class="config-option-desc">{checkboxItem.description}</p>
      {/if}
    </div>
    {#if removeable}
      <Btn
        min
        variant="ghost"
        onclick={async () => {
          await onremove(checkboxItem.value)
        }}
      >
        {$t('btn_remove')}
      </Btn>
    {/if}
  </div>
{/snippet}

<TitleContent name={item.name} desc={item.description}>
  <div class="settings-item-config-checkbox">
    {#if item.enum.length}
      <div class="config-option-list">
        {#each item.enum as enumItem, idx (enumItem.value ?? idx)}
          {@render CheckBoxItem(
            enumItem,
            item.removeable ?? false,
            item.value?.includes(enumItem.value) ?? false,
            (checked) => {
              onchange(enumItem.value, checked)
            }
          )}
        {/each}
      </div>
    {/if}
    {#if item.actionCommands?.length}
      <div class="settings-item-config-checkbox-action">
        {#each item.actionCommands as cmd, idx (idx)}
          <Btn
            min
            onclick={async () => {
              await executeCommand(cmd)
            }}>{item.actionCommandNames?.[idx] ?? cmd}</Btn
          >
        {/each}
      </div>
    {/if}
  </div>
</TitleContent>

<style lang="less">
  .settings-item-config-checkbox {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
  }

  .config-option-list {
    display: flex;
    flex-flow: column nowrap;
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    background-color: var(--journal-surface);
    overflow: hidden;
  }

  .config-option-row {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border-bottom: 1px solid var(--journal-line);
    transition: background-color 0.14s ease;

    &:last-child {
      border-bottom: none;
    }

    &.checked {
      background-color: var(--journal-wash-soft);
    }

    :global(.btn) {
      flex: none;
    }
  }

  .config-option-main {
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    gap: 3px;
    min-width: 0;
  }

  .config-option-desc {
    margin: 0;
    padding-left: 24px;
    font-size: 12px;
    line-height: 1.45;
    color: var(--journal-muted);
    word-break: break-word;
  }

  .settings-item-config-checkbox-action {
    display: flex;
    flex-flow: row wrap;
    gap: 8px;
  }
</style>
