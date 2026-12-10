<script>
  import Pic from './components/Pic.svelte'
  import PlayInfo from './components/PlayInfo.svelte'
  import PlayBtns from './components/PlayBtns.svelte'
  import Container from './components/Container.svelte'
  import PlaylistBtn from '@/components/common/PlaylistBtn/index.svelte'
  import MiniBar from './MiniBar.svelte'
  import MiddleBar from './MiddleBar.svelte'
  import FullBar from './FullBar.svelte'
  import CenterBar from './CenterBar.svelte'
  import CenterMiddleBar from './CenterMiddleBar.svelte'
  import CenterFullBar from './CenterFullBar.svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'

  let width = $state(window.innerWidth)
  const playBarProgressStyle = useSettingValue('common.playBarProgressStyle')
</script>

<svelte:window bind:innerWidth={width} />
{#if width <= 650}
  <Container padding><Pic /><PlayInfo /><PlayBtns /><PlaylistBtn /></Container>
{:else if playBarProgressStyle.val == 'mini'}
  <MiniBar />
{:else if playBarProgressStyle.val == 'middle'}
  <MiddleBar />
{:else if playBarProgressStyle.val == 'full'}
  <FullBar />
{:else if playBarProgressStyle.val == 'centerControlMiddle'}
  <CenterMiddleBar />
{:else if playBarProgressStyle.val == 'centerControlFull'}
  <CenterFullBar />
{:else}
  <CenterBar />
{/if}
