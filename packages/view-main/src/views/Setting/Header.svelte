<script lang="ts">
  import Tab from '@/components/base/Tab.svelte'
  import { i18n, t } from '@/plugins/i18n'
  import { type ViewType, viewTypes } from './shared'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { replace } from '@/plugins/routes'

  const { activeview }: { activeview: ViewType } = $props()
  let langId = useSettingValue('common.langId')
  const viewList = $derived.by(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    langId.val
    return viewTypes.map((t) => ({ id: t, label: i18n.t(`settings__type_${t}`) }))
  })
</script>

<header class="settings-masthead">
  <div class="masthead-top">
    <h1>{$t('setting')}</h1>
    <div class="masthead-tabs">
      <Tab
        list={viewList}
        itemkey="id"
        itemlabel="label"
        value={activeview}
        onchange={(item) => {
          void replace(`/settings?type=${item.id}`)
        }}
      />
    </div>
  </div>
</header>

<style lang="less">
  .settings-masthead {
    flex: none;
    padding: 14px clamp(16px, 2.5vw, 28px) 0;
    background-color: var(--journal-paper);
    border-bottom: 1px solid var(--journal-line);
  }

  .masthead-top {
    display: flex;
    flex-flow: row wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 8px 24px;
    min-width: 0;
  }

  h1 {
    margin: 0 0 10px;
    font-family: var(--journal-serif);
    font-size: clamp(20px, 2.2vw, 26px);
    font-weight: 700;
    line-height: 1.2;
    letter-spacing: -0.015em;
    color: var(--journal-ink);
  }

  .masthead-tabs {
    min-width: 0;
    margin-bottom: -1px;
  }
</style>
