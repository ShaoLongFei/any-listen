<script lang="ts">
  import Logo from './Logo.svelte'
  import Nav from './Nav.svelte'
  import MyList from './MyList/index.svelte'
  import { link, location, query } from '@/plugins/routes'
  let expanded = $state(false)
  $effect(() => { void $location; void $query; expanded = false })
</script>
<aside class="aside">
  {#if import.meta.env.VITE_IS_MAC}<div class="drag-no-any-modal" style="padding-top: calc(env(titlebar-area-height, 30px) + 4px)"></div>{/if}
  <div class="brand"><Logo /></div>
  <div class="mobile-links"><a class:active={$location === '/'} href="/" {@attach link()}>发现</a><a class:active={$query.t === 'topSongs'} href="/online?t=topSongs" {@attach link()}>榜单</a><a class:active={$query.t === 'songlist'} href="/online?t=songlist" {@attach link()}>歌单</a><button aria-expanded={expanded} onclick={() => expanded = !expanded}>{expanded ? '收起 ×' : '我的 ☰'}</button></div>
  <div class="panel" class:expanded><Nav /><MyList /></div>
</aside>
<style lang="less">
  .aside {width:clamp(184px,17vw,232px);display:flex;flex-direction:column;flex:none;min-height:0;background:var(--color-app-background);border-right:1px solid var(--color-border);}
  .panel {display:flex;flex:1;min-height:0;flex-direction:column;}.mobile-links {display:none;}
  @media(max-width:650px){.aside {width:100%;border-right:0;border-bottom:1px solid var(--color-border);z-index:3;position:relative;}.brand {display:none;}.mobile-links {display:flex;align-items:center;gap:6px;padding:7px 12px;}.mobile-links a,.mobile-links button {padding:8px 13px;font-size:14px;font-weight:650;text-decoration:none;color:var(--color-font);border-radius:20px;}.mobile-links .active {background:var(--color-primary-light-300-alpha-700);}.mobile-links button {margin-left:auto;}.panel {display:none;}.panel.expanded {position:absolute;top:100%;left:0;right:0;display:flex;height:min(65dvh,520px);background:var(--color-content-background);box-shadow:var(--ui-shadow-elevated);padding:12px;overflow:auto;}.panel.expanded :global(nav section:first-child){display:none;}}
</style>
