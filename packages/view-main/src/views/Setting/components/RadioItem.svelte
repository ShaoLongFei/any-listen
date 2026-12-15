<script lang="ts" generics="T">
  import Radio from '@/components/base/Radio.svelte'

  let {
    id,
    name,
    desc,
    value,
    checked,
    disabled,
    onselect,
  }: {
    id: string
    name: string
    desc?: string
    disabled?: boolean
    checked: boolean
    value: T
    onselect: (checked: T) => void
  } = $props()
</script>

<div class="settings-item-radio">
  <Radio label={name} {value} {id} {checked} {onselect} {disabled} />
  {#if desc}
    <p class="settings-item-desc">{desc}</p>
  {/if}
</div>

<style lang="less">
  .settings-item-radio {
    display: inline-flex;
    flex-flow: column nowrap;
    gap: 2px;
  }

  .settings-item-desc {
    margin: 0;
    font-size: 12px;
    line-height: 1.45;
    color: var(--journal-muted);
  }
</style>
