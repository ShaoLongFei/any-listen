<script lang="ts">
  import { onMount, tick } from 'svelte'
  import CommentFloor from './CommentFloor.svelte'
  import Pagination from '@/components/material/Pagination.svelte'
  import { t } from '@/plugins/i18n'
  import Btn from '@/components/base/Btn.svelte'
  import { findMusic } from '@/modules/resource/search/music/actions'
  import Loading from '@/components/base/Loading.svelte'
  import { musicComment } from '@/modules/resource/musicComment/action'
  import { resolveCommentSearchExtensionId } from '@/modules/resource/musicComment/sourcesCore'
  import { extensionState } from '@/modules/extension/store/state'
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import {
    createCommentModalController,
    createCommentState,
    type CommentCommonState,
    type CommentState,
  } from './commentModalCore'

  let domTabMain: HTMLElement | null = $state(null)
  let domCommentHot: HTMLDivElement | null = $state(null)
  let domCommentNew: HTMLDivElement | null = $state(null)

  let currentMusicInfo = $state.raw<Koda.Music.MusicInfoOnline | null>(null)
  let tabActiveId = $state<'hot' | 'new'>('hot')
  let available = $state(false)

  let hotComment = $state.raw<CommentState>(createCommentState())
  let newComment = $state.raw<CommentState>(createCommentState())
  let commonState = $state.raw<CommentCommonState>({
    loading: false,
    error: false,
  })

  const updateTabOffset = async () => {
    await tick()
    setTimeout(() => {
      handleToggleTab(tabActiveId, true)
    })
  }

  const handleToggleTab = (id: 'hot' | 'new', force = false) => {
    if (!force && tabActiveId == id) return
    switch (id) {
      case 'hot':
        domTabMain?.scrollTo({ left: 0, behavior: force ? 'instant' : 'smooth' })
        break
      case 'new':
        domTabMain?.scrollTo({ left: domTabMain.clientWidth, behavior: force ? 'instant' : 'smooth' })
        break
    }
    tabActiveId = id
  }

  const controller = createCommentModalController({
    resolveSearchExtensionId: (source) =>
      resolveCommentSearchExtensionId(source, extensionState.resourceList.resources.musicSearch ?? []),
    findMusic,
    fetchComment: musicComment,
    onHotStateChange: (next) => {
      hotComment = next
    },
    onNewStateChange: (next) => {
      newComment = next
    },
    onCommonStateChange: (next) => {
      commonState = next
    },
    onCurrentMusicInfoChange: (next) => {
      currentMusicInfo = next
    },
    onAvailableChange: (next) => {
      available = next
    },
    onPageLoaded: (type) => {
      if (type == 'hot') {
        void tick().then(() => {
          domCommentHot?.scrollTo({ top: 0, behavior: 'smooth' })
        })
      } else {
        void tick().then(() => {
          domCommentNew?.scrollTo({ top: 0, behavior: 'smooth' })
        })
      }
    },
    onTabOffsetUpdate: () => {
      void updateTabOffset()
    },
  })

  const handleToggleHotCommentPage = (page: number) => {
    controller.togglePage('hot', page)
  }

  const handleToggleCommentPage = (page: number) => {
    controller.togglePage('new', page)
  }

  onMount(() => {
    const handleResize = () => {
      void updateTabOffset()
    }

    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('resize', handleResize)
      controller.dispose()
    }
  })

  export const refresh = async () => {
    await controller.refresh()
  }

  export const setInfo = async (musicInfo: Koda.Music.MusicInfo, source: Koda.IPCResource.SourceItem | null) => {
    await controller.setInfo(musicInfo, source)
  }
</script>

<div class="comment-main">
  {#if available}
    <header class="tab-header">
      <button type="button" class="comment-type" class:active={tabActiveId == 'hot'} onclick={() => handleToggleTab('hot')}
        >{$t('music_comment.hot_title')} ({hotComment.total})</button
      >
      <button type="button" class="comment-type" class:active={tabActiveId == 'new'} onclick={() => handleToggleTab('new')}
        >{$t('music_comment.new_title')} ({newComment.total})</button
      >
    </header>
    <main class="tab-main" bind:this={domTabMain}>
      {#if currentMusicInfo}
        <div class="tab-content">
          <div class="tab-content-scroll" bind:this={domCommentHot} {@attach verticalScrollbar({ offset: '0' })}>
            {#if hotComment.isLoadError}
              <Btn
                onclick={() => {
                  controller.retry('hot')
                }}
              >
                {$t('music_comment.hot_load_error')}
              </Btn>
            {:else if hotComment.isLoading && !hotComment.list.length}
              <p class="comment-label">{$t('music_comment.hot_loading')}</p>
            {:else if !hotComment.list.length}
              <p class="comment-label">{$t('music_comment.no_content')}</p>
            {:else}
              <div class:loading={hotComment.isLoading} class="comment-floor">
                <CommentFloor comments={hotComment.list} />
              </div>
            {/if}
            <div class="pagination">
              <Pagination
                count={hotComment.total}
                btnlength={5}
                limit={hotComment.limit}
                page={hotComment.isLoadError ? hotComment.nextPage : hotComment.page}
                onclick={handleToggleHotCommentPage}
              />
            </div>
          </div>
        </div>
        <div class="tab-content">
          <div class="tab-content-scroll" bind:this={domCommentNew} {@attach verticalScrollbar({ offset: '0' })}>
            {#if newComment.isLoadError}
              <Btn
                onclick={() => {
                  controller.retry('new')
                }}
              >
                {$t('music_comment.new_load_error')}
              </Btn>
            {:else if newComment.isLoading && !newComment.list.length}
              <p class="comment-label">{$t('music_comment.new_loading')}</p>
            {:else if !newComment.list.length}
              <p class="comment-label">{$t('music_comment.no_content')}</p>
            {:else}
              <div class:loading={newComment.isLoading} class="comment-floor">
                <CommentFloor comments={newComment.list} />
              </div>
            {/if}
            <div class="pagination">
              <Pagination
                count={newComment.total}
                btnlength={5}
                limit={newComment.limit}
                page={newComment.isLoadError ? newComment.nextPage : newComment.page}
                onclick={handleToggleCommentPage}
              />
            </div>
          </div>
        </div>
      {/if}
    </main>
  {:else}
    <p class="unavailable">{$t('music_comment.unavailable')}</p>
  {/if}
  <Loading loading={commonState.loading} error={commonState.error} onreload={refresh} />
</div>

<style lang="less">
  .comment-main {
    position: relative;
    display: flex;
    flex: auto;
    flex-direction: column;
    min-height: 0;
    background-color: var(--color-primary-light-400-alpha-700);
    border-radius: 4px;
  }

  .tab-header {
    display: flex;
    flex-flow: row nowrap;
    gap: 15px;
    padding: 0 15px;
  }

  .tab-main {
    display: flex;
    flex: auto;
    flex-flow: row nowrap;
    overflow: hidden;
    // scroll-behavior: smooth;
    scroll-snap-type: x mandatory;
  }

  .tab-content {
    position: relative;
    flex-shrink: 0;
    width: 100%;
  }

  .tab-content-scroll {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    padding: 0 15px;
  }

  .comment-label {
    padding: 15px;
    font-size: 14px;
    color: var(--color-font-label);
  }

  .comment-type {
    padding: 5px;
    margin: 5px 0;
    font-size: 13px;
    cursor: pointer;
    background: none;
    border: none;
    transition: @transition-normal;
    transition-property: opacity, color;

    &:hover {
      opacity: 0.7;
    }

    &.active {
      color: var(--color-primary);
    }
  }

  .comment-floor {
    opacity: 1;
    transition: opacity @transition-normal;

    &.loading {
      opacity: 0.4;
    }
  }

  .pagination {
    padding: 10px 0;
  }

  .unavailable {
    flex: auto;
    padding-top: 10%;
    font-size: 14px;
    color: var(--color-font-label);
    text-align: center;
  }
</style>
