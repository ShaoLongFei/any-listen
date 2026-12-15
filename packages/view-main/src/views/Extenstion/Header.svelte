<script lang="ts">
  import Tab from '@/components/base/Tab.svelte'
  import { viewIcons, viewTypes } from './shared'
  import { i18n, t } from '@/plugins/i18n'
  import HeaderActions from './HeaderActions.svelte'

  let { activeview }: { activeview: (typeof viewTypes)[number] } = $props()
  const typeList = $derived(
    viewTypes.map((t) => ({
      id: t,
      href: `/extenstion?type=${t}`,
      label: i18n.t(`extension__type_${t}`),
      icon: viewIcons[t],
    }))
  )
</script>

<header class="ext-masthead">
  <div class="masthead-top">
    <h1>{$t('extenstion')}</h1>
    <HeaderActions />
  </div>
  <div class="masthead-tabs">
    <Tab list={typeList} itemkey="id" itemlabel="label" itemicon="icon" value={activeview} tagname="a" href="href" />
  </div>
</header>

<style lang="less">
  .ext-masthead {
    flex: none;
    padding: 14px clamp(16px, 2.5vw, 28px) 0;
    background-color: var(--journal-paper);
    border-bottom: 1px solid var(--journal-line);
  }

  .masthead-top {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    margin-bottom: 6px;
  }

  h1 {
    margin: 0;
    font-family: var(--journal-serif);
    font-size: clamp(20px, 2.2vw, 26px);
    font-weight: 700;
    line-height: 1.2;
    letter-spacing: -0.015em;
    color: var(--journal-ink);
  }

  .masthead-tabs {
    margin-bottom: -1px;
  }
</style>
