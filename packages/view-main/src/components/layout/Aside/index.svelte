<script lang="ts">
  import { t } from '@/plugins/i18n'
  import Logo from './Logo.svelte'
  import Nav from './Nav.svelte'
  import MyList from './MyList/index.svelte'
  import { location, query } from '@/plugins/routes'
  let expanded = $state(false)
  $effect(() => { void $location; void $query; expanded = false })
</script>
<aside class="aside">
  {#if import.meta.env.VITE_IS_MAC}<div class="drag-no-any-modal" style="padding-top: calc(env(titlebar-area-height, 30px) + 4px)"></div>{/if}
  <div class="brand"><Logo /></div>
  <button class="mobile-menu" aria-label={$t('my_list')} aria-controls="navigation-panel" aria-expanded={expanded} onclick={() => expanded = !expanded}>{expanded ? '×' : '☰'}</button>
  <div id="navigation-panel" class="panel" class:expanded><Nav /><MyList /></div>
</aside>
<style lang="less">
  .aside {width:clamp(185px,18.4vw,220px);display:flex;flex-direction:column;flex:none;min-height:0;background:var(--journal-side);color:var(--journal-ink);--color-font:var(--journal-ink);--color-font-label:var(--journal-muted);--color-primary:var(--journal-accent);border-right:1px solid var(--journal-line);}
  .panel {display:flex;flex:1;min-height:0;flex-direction:column;}
  .mobile-menu {display:none;}
  @media(max-width:650px){
    .aside {position:absolute;top:0;left:0;z-index:3;width:46px;height:100%;border:0;background:none;pointer-events:none;}
    .brand {display:none;}
    .mobile-menu {display:block;flex:none;pointer-events:auto;align-self:center;width:40px;height:40px;margin:5px 0;border:0;border-radius:4px;color:var(--journal-accent);background:transparent;font-size:22px;cursor:pointer;}
    .panel {display:none;}
    .panel.expanded {pointer-events:auto;position:absolute;top:50px;bottom:0;left:0;display:flex;width:min(270px,85vw);background:var(--journal-side);box-shadow:var(--ui-shadow-elevated);padding:8px 0;overflow:auto;}
  }
</style>
