<script lang="ts">
  import Switch from '@/components/base/Switch.svelte'

  let {
    id,
    name,
    desc,
    checked,
    disabled = false,
    onchange,
  }: {
    id: string
    name: string
    desc?: string
    disabled?: boolean
    checked: boolean
    onchange: (checked: boolean) => void
  } = $props()
</script>

<div class="settings-switch-row" class:disabled>
  <div class="switch-copy">
    <label for={id} class="switch-title">{name}</label>
    {#if desc}
      <p class="switch-desc">{desc}</p>
    {/if}
  </div>
  <div class="switch-action">
    <Switch {id} {checked} {disabled} {onchange} arialabel={name} />
  </div>
</div>

<style lang="less">
  .settings-switch-row {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: space-between;
    gap: 16px;

    &.disabled {
      .switch-title {
        cursor: not-allowed;
        opacity: 0.6;
      }
    }
  }

  .switch-copy {
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    gap: 3px;
    min-width: 0;
  }

  .switch-title {
    font-size: 14px;
    font-weight: 500;
    line-height: 1.4;
    color: var(--journal-ink);
    cursor: pointer;
  }

  .switch-desc {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--journal-muted);
    max-width: 58ch;
  }

  .switch-action {
    flex: none;
  }
</style>
