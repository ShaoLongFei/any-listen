<script lang="ts">
  import InputItem from '../components/InputItem.svelte'
  import CheckboxItem from '../components/CheckboxItem.svelte'
  import RadioItem from '../components/RadioItem.svelte'
  import SelectionItem from '../components/SelectionItem.svelte'
  import TitleContent from '../components/TitleContent.svelte'
  import SegmentedControl from '@/components/base/SegmentedControl.svelte'
  import type { EnumItem, SettingListCommonItem } from './settings'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { updateSetting } from '@/modules/setting/store/action'
  import RadioGroup from '../components/RadioGroup.svelte'
  import { t } from '@/plugins/i18n'

  let {
    item,
  }: {
    item: SettingListCommonItem
  } = $props()

  let list = $state.raw<EnumItem[]>([])

  $effect(() => {
    const current = item
    let active = true
    let unsub: (() => void) | undefined
    if (current.type == 'radio') {
      if (current.asyncEnum) {
        void current.asyncEnum().then((res) => {
          if (active) list = res
        })
      } else {
        list = current.enum ?? []
      }
      if (current.enumUpdated) {
        unsub = current.enumUpdated((res) => {
          if (active) list = res
        })
      }
    } else {
      list = []
    }

    return () => {
      active = false
      unsub?.()
    }
  })

  // svelte-ignore state_referenced_locally
  let setting = useSettingValue(item.field)

  const handleRadioSelect = (val: string | number) => {
    if (item.onUpdate) {
      item.onUpdate(val as never)
    } else {
      void updateSetting({ [item.field]: val })
    }
    item.onChnaged?.(val as never)
  }
</script>

{#if item.type === 'input'}
  <InputItem
    id={`appSetting_${item.field}_${item.type}`}
    name={$t(item.name)}
    desc={item.description && $t(item.description)}
    textarea={item.textarea}
    value={setting.val as string}
    onchange={(val) => {
      if (item.onUpdate) {
        item.onUpdate(val.trim())
      } else {
        void updateSetting({ [item.field]: val.trim() })
      }
      item.onChnaged?.(val.trim())
    }}
  />
{:else if item.type === 'boolean'}
  <CheckboxItem
    id={`appSetting_${item.field}_${item.type}`}
    name={$t(item.name)}
    desc={item.description && $t(item.description)}
    checked={setting.val as boolean}
    onchange={(val) => {
      if (item.onUpdate) {
        item.onUpdate(val)
      } else {
        void updateSetting({ [item.field]: val })
      }
      item.onChnaged?.(val)
    }}
  />
{:else if item.type === 'radio'}
  {#if list.length > 0 && list.length <= 3}
    <TitleContent name={$t(item.name)} desc={item.description && $t(item.description)}>
      <SegmentedControl
        arialabel={$t(item.name)}
        value={setting.val as string | number}
        options={list.map((r) => ({ value: r.value, label: $t(r.name), disabled: r.disabled }))}
        onchange={handleRadioSelect}
      />
    </TitleContent>
  {:else}
    <RadioGroup name={$t(item.name)} desc={item.description && $t(item.description)}>
      {#each list as radioItem (radioItem.value)}
        <RadioItem
          id={`appSetting_${item.field}_${item.type}_${radioItem.value}`}
          name={$t(radioItem.name)}
          value={radioItem.value}
          checked={(setting.val as string | number) == radioItem.value}
          disabled={radioItem.disabled}
          onselect={handleRadioSelect}
        />
      {/each}
    </RadioGroup>
  {/if}
{:else if item.type === 'selection'}
  <SelectionItem
    name={$t(item.name)}
    desc={item.description && $t(item.description)}
    value={setting.val as string | number}
    list={item.enum.map((n) => ({ label: n.name, value: n.value }))}
    onchange={(val) => {
      if (item.onUpdate) {
        item.onUpdate(val)
      } else {
        void updateSetting({ [item.field]: val })
      }
      item.onChnaged?.(val)
    }}
  />
{/if}
