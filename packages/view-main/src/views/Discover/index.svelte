<script lang="ts">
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
    } catch { showNotify('暂时无法播放这张歌单，请稍后重试。') }
    finally { playing = false }
  }
</script>

{#snippet state(text: string, retry = true)}
  <div class="notice" role="status">{text}
    {#if retry}<button onclick={() => revision++}>重新加载 ↻</button>{/if}
  </div>
{/snippet}

<main class="view-container discover">
  <div class="page">
    <header><span class="eyebrow">ANY LISTEN &nbsp; / &nbsp; DISCOVERY</span><h1>发现音乐</h1></header>
    {#if !enabled.val}
      <section class="welcome feature"><div class="record" aria-hidden="true"></div><div><span class="eyebrow">LISTENING ROOM &nbsp; / &nbsp; 个人音乐空间</span><h2>从你的音乐库开始</h2><p>在线资源尚未开启。你仍可收听自己的歌单，或前往设置开启在线榜单与推荐。</p><div class="actions"><a class="primary" href="/settings?type=app&id=onlineResource" {@attach link()}>前往设置 ↗</a><a href={'/library?id='+LIST_IDS.LOVE} {@attach link()}>打开收藏 →</a></div></div></section>
      <section class="collection"><div class="heading"><div><span class="eyebrow">YOUR LIBRARY</span><h2>我的音乐库</h2></div></div><div class="library-grid">{#each $userListsAll.slice(0,8) as row (row.id)}<a href={'/library?id='+encodeURIComponent(row.id)} {@attach link()}><span class="library-icon"><SvgIcon name={row.id === LIST_IDS.LOVE ? 'music_heart' : row.id === LIST_IDS.LAST_PLAYED ? 'memories' : 'playlist'} /></span><strong>{row.name}</strong><span>↗</span></a>{/each}</div></section>
    {:else}
    <div class="feature-grid">
      <section class="feature">
        <span class="eyebrow">本期推荐 &nbsp; / &nbsp; SPOTLIGHT</span>
        {#if lists}
          {#await lists}{@render state('正在获取推荐歌单…', false)}{:then items}
            {#if items[0]}
              {@const item = items[0]}
              <div class="feature-body"><a class="jacket" href={listUrl(item.id)} {@attach link()}><Image src={item.img} alt={item.name} loading="eager" /></a>
                <div class="feature-info"><h2>{item.name}</h2>{#if item.author}<p>{item.author}</p>{/if}
                  <div class="actions"><button class="primary" disabled={playing} onclick={() => play(item.id)}>{playing ? '正在载入…' : '▶ 播放歌单'}</button><a href={listUrl(item.id)} {@attach link()}>查看曲目 ↗</a></div>
                </div></div>
            {:else}{@render state('当前来源没有返回推荐歌单。')}{/if}
          {:catch}{@render state('推荐歌单加载失败，请检查网络或重试。')}{/await}
        {:else}{@render state(enabled.val ? '未发现可提供歌单的来源，请检查扩展。' : '在线资源已关闭，可在设置中启用。', false)}{/if}
      </section>
      <section class="charts"><div class="heading"><div><span class="eyebrow">CHARTS</span><h2>热门榜单</h2></div><a href="/online?t=topSongs" {@attach link()}>全部 ↗</a></div>
        {#if charts && chartProvider}{#await charts}{@render state('正在获取榜单…', false)}{:then rows}
          {#each rows.slice(0,3) as row, i (row.id)}<a class="chart" href={buildTopSongsDetailUrl({id:row.id, sid:getSourceId(chartProvider)}).url} {@attach link()}><small>0{i+1}</small><span class="thumb"><Image src={row.pic} alt="" /></span><strong>{row.name}</strong><span>↗</span></a>{:else}{@render state('当前来源没有返回榜单。')}{/each}
        {:catch}{@render state('榜单加载失败，请检查网络或重试。')}{/await}
        {:else}{@render state(enabled.val ? '暂无榜单来源，请检查扩展。' : '在线资源已关闭。', false)}{/if}
      </section>
    </div>
    <section class="collection"><div class="heading"><div><span class="eyebrow">THE COLLECTION</span><h2>歌单精选</h2></div><a href="/online?t=songlist" {@attach link()}>全部歌单 ↗</a></div>
      {#if lists}{#await lists}{@render state('正在获取歌单…', false)}{:then items}<div class="shelf">{#each items.slice(1) as item (item.id)}<a href={listUrl(item.id)} {@attach link()}><span class="cover"><Image src={item.img} alt="" /></span><strong>{item.name}</strong><small>{item.author || '在线歌单'}</small></a>{:else}<p>暂无更多歌单</p>{/each}</div>{:catch}{@render state('歌单来源暂不可用。')}{/await}
      {:else}<div class="notice">可前往 <a href="/extenstion" {@attach link()}>扩展管理 ↗</a> 查看音乐来源。</div>{/if}
    </section>
    {/if}
  </div>
</main>

<style lang="less">
  .discover {overflow: auto; overscroll-behavior: contain; color:var(--color-font);}
  .page {max-width:1500px; margin:auto; padding:18px clamp(18px,3vw,54px) 40px;}
  header {padding-bottom:20px;}
  h1,h2,p {margin:0;} h1 {font-size:clamp(32px,4vw,54px);line-height:1.18;letter-spacing:-.06em;font-weight:800;}
  .eyebrow {display:block;font-size:10px;letter-spacing:.17em;font-weight:750;margin-bottom:7px;}
  a {color:inherit;text-decoration:none;} a:hover strong,.heading a:hover {text-decoration:underline;}
  .feature-grid {display:grid;grid-template-columns:minmax(0,1.65fr) minmax(230px,1fr);gap:16px;}
  .feature,.charts {min-width:0;border-radius:18px;padding:clamp(16px,1.7vw,28px);}
  .feature {position:relative;overflow:hidden;background:#123e35;color:#f7ffe7;}
  .feature::before {content:'';position:absolute;inset:0;pointer-events:none;background:repeating-radial-gradient(circle at 18% 88%,transparent 0 11px,#c3ff9718 12px 13px,transparent 14px 21px);}
  .feature>* {position:relative;}.feature .eyebrow {color:#d2f7a9;}
  .feature-body {display:flex;align-items:center;gap:clamp(15px,2vw,32px);margin-top:18px;}
  .jacket {display:block;width:35%;max-width:190px;aspect-ratio:1;flex:none;overflow:hidden;border-radius:8px;box-shadow:0 9px 22px #0004;}
  .feature-info {min-width:0;} .feature-info h2 {font-size:clamp(21px,2vw,32px);line-height:1.28;display:-webkit-box;line-clamp:3;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;}
  .feature-info p {font-size:13px;margin-top:9px;color:#d4e8dd;}
  .actions {display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:18px;font-size:12px;}
  .primary {background:#dcffac;color:#153529;border:0;border-radius:30px;padding:10px 15px;font-weight:700;cursor:pointer;}
  .charts {background:var(--ui-surface-elevated);border:1px solid var(--color-border);}
  .heading,.chart {display:flex;align-items:center;justify-content:space-between;gap:10px;}
  .heading h2 {font-size:24px;font-weight:750;letter-spacing:-.045em;}.heading a {font-size:12px;white-space:nowrap;}
  .chart {padding:7px 0;border-top:1px solid var(--color-border);font-size:14px;}.charts .heading {margin-bottom:10px;}
  .chart strong {flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}.thumb {display:block;width:34px;height:34px;flex:none;}.chart small {font-weight:700;opacity:.68;font-variant-numeric:tabular-nums;}
  .collection {margin-top:28px;}.collection .heading {margin-bottom:16px;}.shelf {display:grid;grid-template-columns:repeat(auto-fill,minmax(136px,1fr));gap:18px;}
  .shelf a {display:grid;min-width:0;align-content:start;gap:5px;}.cover {display:block;aspect-ratio:1;overflow:hidden;border-radius:12px;margin-bottom:3px;}.shelf strong {font-size:14px;line-height:1.4;display:-webkit-box;line-clamp:2;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}.shelf small {font-size:12px;color:var(--color-font-label);}
  .notice {padding:20px 0;line-height:1.6;font-size:14px;}.notice button {display:block;color:inherit;text-decoration:underline;margin-top:10px;cursor:pointer;}
  .welcome {display:flex;align-items:center;gap:clamp(18px,4vw,65px);padding:clamp(20px,3.5vw,56px);}.welcome h2 {font-size:clamp(22px,3vw,40px);font-weight:750;}.welcome p {max-width:440px;line-height:1.7;font-size:14px;margin-top:10px;}.record {width:22%;max-width:185px;flex:none;aspect-ratio:1;border-radius:50%;background:radial-gradient(circle,#14382c 0 3%,#dcffac 3.5% 22%,#164535 23%,transparent 24%),repeating-radial-gradient(circle,#203c36 0 2px,#0e2420 3px 4px);box-shadow:8px 12px 18px #00180d77;border:1px solid #ffffff44;}.library-grid {display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;}.library-grid a {display:flex;align-items:center;gap:12px;padding:14px;border-radius:12px;border:1px solid var(--color-border);background:var(--ui-surface-elevated);}.library-grid a>span:last-child {margin-left:auto;}.library-icon {display:grid;place-items:center;width:42px;aspect-ratio:1;border-radius:10px;background:var(--color-primary-light-300-alpha-700);}.library-icon :global(svg){width:23px;height:23px;}
  @media(max-width:820px){.feature-grid {grid-template-columns:1fr;}.charts .chart {display:inline-flex;vertical-align:top;width:32%;}.charts .chart small,.charts .chart>span:last-child {display:none;}}
  @media(max-width:600px){.page {padding:12px 16px 26px;}header {padding-bottom:12px;}.feature-grid {gap:12px;}.feature-body {margin-top:10px;}.feature,.charts {border-radius:14px;padding:14px;}.actions {margin-top:10px;gap:8px;}.collection {margin-top:19px;}.shelf {grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;}.charts .chart {width:100%;display:flex;}.charts .chart small,.charts .chart>span:last-child {display:block;}.heading h2 {font-size:21px;}.chart {padding:4px 0;}.thumb {width:28px;height:28px;}}
</style>
