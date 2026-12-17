<script lang="ts">
  import { isShowPlayDetail } from '@/modules/playDetail/reactive.svelte'
  import { setShowPlayDetail } from '@/modules/playDetail/store/action'
  import { fly } from 'svelte/transition'
  import Header from './Header.svelte'
  import Main from './Main.svelte'
  import AmbientCommentWall from './AmbientCommentWall.svelte'
  import { usePlayDetailHotComments } from './shared/hotComments.svelte'
  import { useHidePlayDtail } from './shared/useHidePlayDtail'
  import Footer from './Footer/index.svelte'
  import { playDetailState } from '@/modules/playDetail/store/state'
  import { tick, untrack } from 'svelte'
  import { MODAL_CLASSNAMES } from '@/shared/constants'
  import { t } from '@/plugins/i18n'

  let introend = $state(playDetailState.isShowPlayDetail)
  const hotComments = usePlayDetailHotComments()
  const hidePlayDtail = useHidePlayDtail()
  let domContainer: HTMLElement | null = $state(null)

  let parentNode: HTMLElement | null | undefined = null
  $effect(() => {
    if (!$isShowPlayDetail) {
      if (parentNode) {
        parentNode.classList.remove(MODAL_CLASSNAMES.fullscreenModal)
        parentNode = null
      }
      return
    }

    untrack(() => {
      void tick().then(() => {
        parentNode = domContainer?.parentElement
        if (!parentNode) return
        parentNode.classList.add(MODAL_CLASSNAMES.fullscreenModal)
      })
    })
  })
</script>

{#if $isShowPlayDetail}
  <div
    in:fly={{ y: '100%', duration: 220, opacity: 1, delay: 10 }}
    out:fly={{ y: '100%', duration: 180, opacity: 1, delay: 10 }}
    class="play-detail"
    role="dialog"
    aria-modal="true"
    aria-label={$t('settings.play_detail')}
    tabindex="-1"
    bind:this={domContainer}
    onkeydown={(e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setShowPlayDetail(false)
      }
    }}
    oncontextmenu={hidePlayDtail}
    onintroend={() => {
      introend = true
    }}
    onoutroend={() => {
      introend = false
    }}
  >
    <AmbientCommentWall comments={hotComments.val.comments} musicInfo={hotComments.val.musicInfo} />
    <Header />
    <Main {introend} comments={hotComments.val.comments} musicInfo={hotComments.val.musicInfo} />
    <Footer {introend} />
  </div>
{/if}

<style lang="less">
  .play-detail {
    position: absolute;
    inset: 0;
    z-index: 10;
    display: flex;
    flex-flow: column nowrap;
    width: 100%;
    height: 100%;
    contain: strict;
    color: var(--journal-ink);
    background-color: var(--journal-paper);
    outline: none;
  }
</style>
