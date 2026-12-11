<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { musicInfo } from '@/modules/player/reactive.svelte'
  import { setShowPlayDetail } from '@/modules/playDetail/store/commit'
  import { userListsAll } from '@/modules/musicLibrary/reactive.svelte'
  import { LIST_IDS } from '@any-listen/common/constants'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { link } from '@/plugins/routes'
  import Image from '@/components/base/Image.svelte'
  import { getSourceId, useResourceList } from '../Online/shared.svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { getData as getCharts, resetTopSongs } from '@/modules/resource/topSongs/list/actions'
  import { getData as getLists, resetListInfo } from '@/modules/resource/songlist/list/actions'
  import { getData as getSorts } from '@/modules/resource/songlist/sorts/actions'
  import { buildSonglistDetailUrl } from '../Online/Songlist/shared.svelte'
  import { buildTopSongsDetailUrl } from '../Online/TopSongs/shared.svelte'
  import { songlistDetail } from '@/shared/ipc/resource'
  import { playOnlineList } from '@/modules/player/store/actions'
  import { showNotify } from '@/components/apis/notify'

  const services = useResourceList('songlist'), rankings = useResourceList('topSongs')
  const enabled = useSettingValue('onlineResource.enable')
  const provider = $derived(enabled.val && services.val.songlist?.[0] || undefined)
  const chartProvider = $derived(enabled.val && rankings.val.topSongs?.[0] || undefined)
  let revision = $state(0), playing = $state(false)
  const loadLists = async (source: AnyListen.Extension.ResourceItem, refresh: number) => {
    if (refresh) resetListInfo(source.extensionId, source.id)
    const sorts = await getSorts(source.extensionId, source.id)
    return (await getLists(source.extensionId, source.id, '', sorts[0]?.id || '', 1, 12).promise).list
  }
  const lists = $derived(provider ? loadLists(provider, revision) : undefined)
  const charts = $derived.by(() => {
    if (!chartProvider) return undefined
    if (revision) resetTopSongs(chartProvider.extensionId, chartProvider.id)
    return getCharts(chartProvider.extensionId, chartProvider.id)
  })
  const listUrl = (id: string) => buildSonglistDetailUrl({ id, sid: getSourceId(provider!) }).url
  const play = async (id: string) => {
    if (!provider || playing) return
    const meta = { extensionId: provider.extensionId, source: provider.id }
    playing = true
    try {
      const { list } = await songlistDetail({ ...meta, id, page: 1, limit: 30 })
      if (!list.length) throw Error()
      await playOnlineList(id, list, 0, 'songlist', meta, true)
    } catch { showNotify($t('list_error')) }
    finally { playing = false }
  }
</script>

{#snippet notice(text: string, retry = false)}
  <div class="notice" role="status">{text}
    {#if retry}<button onclick={() => revision++}>{$t('list_reload')} ↻</button>{/if}
  </div>
{/snippet}

<main class="view-container discover">
  <div class="page">
    <section class="feature">
      {#if !enabled.val}
        <div class="hero">
          <div><small>{$t('journal.title')}</small><h1>{$musicInfo.name || $t('library__collection')}</h1>
            <p>{$musicInfo.singer || $t('journal.offline')}</p>
            <div class="actions"><a class="primary" href={'/library?id='+LIST_IDS.LOVE} {@attach link()}>{$t('list_name__love')}</a><a href="/settings?type=app&id=onlineResource" {@attach link()}>{$t('setting')} ↗</a></div>
          </div>
          {#if $musicInfo.id}<button class="jacket" aria-label={$t('settings.play_detail')} onclick={() => setShowPlayDetail(true)}><Image src={$musicInfo.pic} alt="" /></button>
          {:else}<div class="record-sleeve" aria-hidden="true"><div class="record"></div></div>{/if}
        </div>
      {:else if lists}
        {#await lists}{@render notice($t('list_loading'))}
        {:then items}
          {#if items[0]}
            {@const item = items[0]}
            <div class="hero">
              <div><small>{$t('journal.title')}</small><h1>{item.name}</h1>{#if item.author}<p>{item.author}</p>{/if}
                <div class="actions"><button class="primary" disabled={playing} onclick={() => play(item.id)}>{playing ? $t('loading') : $t('play_all')}</button><a href={listUrl(item.id)} {@attach link()}>{$t('online.songlist.open_list')} ↗</a></div>
              </div>
              <a class="jacket" href={listUrl(item.id)} {@attach link()}><Image src={item.img} alt={item.name} loading="eager" /></a>
            </div>
          {:else}{@render notice($t('no_item'), true)}{/if}
        {:catch}{@render notice($t('list_error'), true)}{/await}
      {:else}<h1>{$t('journal.title')}</h1>{@render notice($t('journal.no_provider'))}{/if}
    </section>
    {#if !enabled.val}
      <section><div class="heading"><h2>{$t('my_list')}</h2></div><div class="library-grid">
        {#each $userListsAll.slice(0,8) as row (row.id)}
          <a class="library-row" href={'/library?id='+encodeURIComponent(row.id)} {@attach link()}><SvgIcon name={row.id === LIST_IDS.LOVE ? 'music_heart' : row.id === LIST_IDS.LAST_PLAYED ? 'memories' : 'playlist'} /><strong>{row.name}</strong></a>
        {/each}
      </div></section>
    {:else}
      <div class="sections">
        <section><div class="heading"><h2>{$t('journal.selections')}</h2><a href="/online?t=songlist" {@attach link()}>{$t('online__type_songlist')} ↗</a></div>
          {#if lists}{#await lists}{@render notice($t('list_loading'))}{:then items}<div class="shelf">
            {#each items.slice(1) as item (item.id)}<a href={listUrl(item.id)} {@attach link()}><span class="cover"><Image src={item.img} alt="" /></span><strong>{item.name}</strong><p>{item.author}</p></a>{:else}{@render notice($t('no_item'))}{/each}
          </div>{:catch}{@render notice($t('list_error'), true)}{/await}
          {:else}<a href="/extenstion" {@attach link()}>{$t('extenstion')} ↗</a>{/if}
        </section>
        <section><div class="heading"><h2>{$t('online__type_topSongs')}</h2><a href="/online?t=topSongs" {@attach link()}>{$t('online_resources')} ↗</a></div>
          {#if charts && chartProvider}{#await charts}{@render notice($t('list_loading'))}{:then rows}
            {#each rows.slice(0,3) as row, i (row.id)}<a class="chart" href={buildTopSongsDetailUrl({id:row.id, sid:getSourceId(chartProvider)}).url} {@attach link()}><small>0{i+1}</small><span class="thumb"><Image src={row.pic} alt="" /></span><strong>{row.name}</strong></a>{:else}{@render notice($t('no_item'), true)}{/each}
          {:catch}{@render notice($t('list_error'), true)}{/await}
          {:else}{@render notice($t('journal.no_provider'))}{/if}
        </section>
      </div>
    {/if}
  </div>
</main>

<style lang="less">
  .discover {overflow:auto; overscroll-behavior:contain; background:var(--journal-paper); color:var(--journal-ink);}
  .page {max-width:1500px; margin:auto; padding:22px clamp(20px,3.4vw,62px) 40px;}
  h1,h2 {margin:0; font-family:var(--journal-serif); line-height:1.15; overflow-wrap:anywhere;}
  h1 {font-size:clamp(32px,3.7vw,60px); margin:8px 0;}
  h2 {font-size:24px;}
  p {margin:9px 0; color:var(--journal-muted); overflow-wrap:anywhere;}
  a {color:inherit;text-decoration:none;} a:hover,button:hover {color:var(--journal-accent);}
  .feature {margin-bottom:24px;}
  .hero {display:grid;grid-template-columns:minmax(0,1fr) 39%;align-items:center;gap:24px;}
  .hero small,.chart small {color:var(--journal-accent);font-weight:650;}
  .hero h1,.shelf strong {display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;}
  .jacket,.record-sleeve {display:block;height:clamp(155px,18vw,260px);width:100%;padding:0;border:5px solid #fffaf0;box-shadow:2px 3px 0 #cdbfae;overflow:hidden;}
  .jacket :global(.pic),.cover :global(.pic) {border-radius:0;}
  .record-sleeve {display:grid;place-items:center;background:#d7b8ab;}
  .record {height:82%;aspect-ratio:1;border-radius:50%;background:radial-gradient(circle,#e3cdb2 0 2%,var(--journal-accent) 2.5% 28%,#342f2d 29% 30%,transparent 31%),repeating-radial-gradient(circle,#383331 0 2px,#2c2826 3px 4px);}
  .actions,.heading,.chart,.library-row {display:flex;align-items:center;gap:12px;}
  .actions {margin-top:15px;flex-wrap:wrap;font-size:14px;}
  .primary {border:0;border-radius:3px;background:var(--journal-accent);color:#fff;padding:8px 15px;cursor:pointer;}
  .primary:hover {color:#fff;text-decoration:underline;}
  .sections {display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:28px;}
  .heading {justify-content:space-between;border-bottom:1px solid var(--journal-line);padding-bottom:8px;margin-bottom:12px;}
  .heading a,.shelf p {font-size:12px;color:var(--journal-muted);}
  .chart,.library-row {padding:8px 0;border-bottom:1px solid var(--journal-line);}
  .chart strong,.library-row strong {min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .thumb {display:block;flex:none;width:38px;height:38px;}
  .shelf,.library-grid {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;}
  .cover {display:block;aspect-ratio:1;overflow:hidden;margin-bottom:6px;}
  .shelf strong {font-size:14px;overflow-wrap:anywhere;-webkit-line-clamp:2;} .shelf p {margin:3px 0;}
  .library-row :global(svg) {flex:none;width:20px;color:var(--journal-accent);}
  .notice {padding:16px 0;color:var(--journal-muted);}.notice button {display:block;color:var(--journal-accent);text-decoration:underline;margin-top:6px;}
  @media(max-width:760px){.hero {grid-template-columns:minmax(0,1fr) 32%;gap:10px;}.jacket,.record-sleeve {height:135px;}.record {height:auto;width:88%;}.page {padding:16px;}.sections {grid-template-columns:1fr;}.library-grid {grid-template-columns:repeat(2,minmax(0,1fr));}.hero h1 {font-size:28px;}.hero p {font-size:13px;}.actions {font-size:12px;gap:8px;}.shelf {gap:8px;}.heading h2 {font-size:21px;}}
</style>
