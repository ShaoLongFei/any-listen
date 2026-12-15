<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import Selection from '@/components/base/Selection.svelte'
  import type { LogType } from './shared'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { t } from '@/plugins/i18n'
  import Tab from '@/components/base/Tab.svelte'
  import { LogTypeTabs } from './shared'

  let {
    logs,
    activeLogType = $bindable(),
    avtiveLog,
    onchange,
    ontobottom,
    onclear,
  }: {
    logs: Array<{ value: string; name: string }>
    activeLogType: LogType
    avtiveLog: string
    onchange: (id: string) => void
    ontobottom?: () => void
    onclear: () => void
  } = $props()

  let logTypeTabs = $derived(LogTypeTabs.map((type) => ({ name: $t(`logs.${type}`), value: type })))
</script>

<div class="log-header">
  <div class="log-header-type">
    {#if logTypeTabs.length > 1}
      <Tab list={logTypeTabs} bind:value={activeLogType} itemkey="value" itemlabel="name" min />
    {/if}
  </div>
  <div class="log-header-action">
    {#if logs.length}
      <Selection value={avtiveLog} list={logs} itemkey="value" itemname="name" {onchange} />
      {#if ontobottom}
        <Btn min onclick={ontobottom}>{$t('logs.btn_to_bottom')}</Btn>
      {/if}
      <Btn icon onclick={onclear} aria-label={$t('logs.btn_clear')}>
        <SvgIcon name="erase" />
      </Btn>
    {/if}
  </div>
</div>

<style lang="less">
  .log-header {
    display: flex;
    flex: none;
    flex-flow: row wrap;
    gap: 8px 16px;
    align-items: center;
    justify-content: space-between;
    min-width: 0;
    padding-bottom: 10px;
  }

  .log-header-action {
    display: flex;
    flex-flow: row wrap;
    gap: 8px;
    align-items: center;
  }
</style>
