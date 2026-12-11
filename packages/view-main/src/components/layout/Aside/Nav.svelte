<script lang="ts">
  import { link, location, query } from '@/plugins/routes'
  import { t } from '@/plugins/i18n'
  import { LIST_IDS } from '@any-listen/common/constants'
  import { useExtensionError, useExtensionNewVersionNum } from '@/modules/extension/reactive.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  const recent = `/library?id=${LIST_IDS.LAST_PLAYED}`
  const updates = useExtensionNewVersionNum(), error = useExtensionError()
  const groups = $derived([
    { label: $t('journal.discover'), items: [['/', $t('journal.discover'), 'home'], ['/online?t=topSongs', $t('online__type_topSongs'), 'increase'], ['/online?t=songlist', $t('online__type_songlist'), 'music_library']] },
    { label: $t('library__collection'), items: [[recent,$t('list_name__last_play'),'memories'], ['/settings',$t('setting'),'settings'], ['/extenstion',$t('extenstion'),'puzzle']] },
  ])
  const selected = $derived($location === '/online' ? '/online?t='+$query.t : $location.startsWith('/online/') ? '/online?t='+$location.split('/')[2] : $location === '/library' && $query.id === LIST_IDS.LAST_PLAYED ? recent : $location)
</script>
<nav aria-label={$t('journal.discover')}>{#each groups as group}
  <section><h2>{group.label}</h2>{#each group.items as [url,name,icon]}
    <a href={url} {@attach link()} class:active={selected === url} aria-current={selected === url ? 'page' : undefined}><SvgIcon name={icon} /><span>{name}</span>{#if url === '/extenstion' && (updates.val || error.val)}<small>{error.val ? '!' : updates.val}</small>{/if}</a>
  {/each}</section>{/each}</nav>
<style lang="less">
  nav {padding:4px 14px;flex:none;}section {margin-bottom:16px;}h2 {font-size:11px;font-weight:650;letter-spacing:.1em;color:var(--color-font-label);padding:0 10px;margin-bottom:6px;}
  a {display:flex;gap:12px;align-items:center;min-height:36px;padding:4px 12px;color:var(--color-font);text-decoration:none;border-radius:4px;font-size:14px;}
  a:hover {background:var(--color-primary-light-400-alpha-700);}a.active {font-weight:750;color:var(--journal-accent);background:#e5d6cb;}
  a :global(svg) {width:18px;height:18px;}small {margin-left:auto;}
</style>
