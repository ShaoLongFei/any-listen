<script lang="ts">
  import Header from './Header.svelte'
  import { location, query } from '@/plugins/routes'
  import { urlParamKeyMap, viewResourceMap, viewTypes } from './shared.svelte'
  import Search from './Search/Search.svelte'
  import Songlist from './Songlist/Songlist.svelte'
  import TopSongs from './TopSongs/TopSongs.svelte'
  import Album from './Album/Album.svelte'
  import Singer from './Singer/Singer.svelte'
  import { resourceList } from '@/modules/extension/reactive.svelte'
  import { link } from '@/plugins/routes'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  const enabled = useSettingValue('onlineResource.enable')
  import { setLastHistory } from '@/modules/resource/actions'

  type ViewType = (typeof viewTypes)[number] | undefined
  let activeView = $derived.by<ViewType>(() => {
    let type = $query[urlParamKeyMap.type] as ViewType
    type = viewTypes.find((t) => t == type)
    const resList = Object.keys($resourceList.resources) as AnyListen.Extension.ResourceAction[]
    if (type) {
      const resKeys = viewResourceMap[type]
      if (resKeys.some((r) => resList.includes(r))) {
        return type
      }
    }
    type = Object.entries(viewResourceMap).find(([, resKeys]) => {
      return resKeys.some((r) => resList.includes(r))
    })?.[0] as ViewType
    if (type) return type
  })

  $effect(() => {
    setLastHistory($location, { ...$query })
  })
</script>

<div class="view-container container">
  {#if enabled.val && activeView}
    <div class="intro"><small>ANY LISTEN &nbsp; / &nbsp; CATALOG</small><h1>{({songlist:'在线歌单',topSongs:'音乐榜单',album:'专辑',singer:'歌手',search:'音乐搜索'})[activeView]}</h1></div>
    <Header activeview={activeView} />
    {#if activeView == 'search'}
      <Search />
    {:else if activeView == 'songlist'}
      <Songlist />
    {:else if activeView == 'topSongs'}
      <TopSongs />
    {:else if activeView == 'album'}
      <Album />
    {:else if activeView == 'singer'}
      <Singer />
    {/if}
  {:else}
    <div class="intro"><small>ANY LISTEN &nbsp; / &nbsp; CATALOG</small><h1>在线发现</h1><p>{enabled.val ? '暂无可用的在线来源，请检查扩展。' : '在线资源尚未开启。请在设置中的「在线资源」开启后浏览歌单与榜单。'}</p><a href={enabled.val ? '/extenstion' : '/settings?type=app&id=onlineResource'} {@attach link()}>{enabled.val ? '管理扩展' : '前往设置'} ↗</a></div>
  {/if}
</div>

<style lang="less">
  .container {
    // padding: 10px 15px;
    display: flex;
    flex-flow: column nowrap;
    > :global(div) {
      min-height: 0;
    }
  }
  .intro {flex:none;padding:14px 18px 10px;}.intro small {font-size:10px;letter-spacing:.16em;}.intro h1 {font-size:clamp(26px,3vw,40px);font-weight:800;letter-spacing:-.05em;}.intro p {margin:14px 0;}.intro a {color:inherit;}
</style>
