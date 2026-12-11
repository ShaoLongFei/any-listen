<script lang="ts">
  import Tab from '@/components/base/Tab.svelte'
  import { query } from '@/plugins/routes'
  import { t } from '@/plugins/i18n'
  import { tabIcons, viewTypes, urlParamKeyMap } from './shared.svelte'
  import { catalogViews } from './catalog'
  import { resourceList } from '@/modules/extension/reactive.svelte'
  import { pushRoute } from '@/modules/resource/actions'

  let { activeview }: { activeview: (typeof viewTypes)[number] } = $props()
  const typeList = $derived.by(() => {
    return catalogViews($resourceList.resources)
      .map((view) => {
        return { id: view, icon: tabIcons[view], label: $t(`online__type_${view}`) }
      })
  })
</script>

<header class="header">
  <Tab
    list={typeList}
    itemkey="id"
    itemlabel="label"
    itemicon="icon"
    value={activeview}
    min
    onchange={(item) => {
      pushRoute('/online', { [urlParamKeyMap.type]: item.id, s: $query.s })
    }}
  />
  <div id="online-header-right"></div>
</header>

<style lang="less">
  .header {
    display: flex;
    flex: none;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    padding: 0 15px;
    // padding: 8px 0;
    // background-color: var(--color-primary-light-400-alpha-800);
    // border-radius: @radius-border;

    // h2 {
    //   font-size: 18px;
    //   padding: 0 15px;
    // }
  }
</style>
