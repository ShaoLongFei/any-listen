<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { t } from '@/plugins/i18n'
  import type { ListInfo } from './type'
  import Image from '@/components/base/Image.svelte'
  import Dropdown from '@/components/material/Dropdown.svelte'
  import BtnMerge from '@/components/base/BtnMerge.svelte'
  import type { Snippet } from 'svelte'
  import { buildDownloadCollectionMetaFromListInfo, openCollectionDownloadModal } from '@/modules/download/actions'
  import { downloadStore } from '@/modules/download/store.svelte'

  let {
    source,
    disabled,
    listinfo,
    tracks = [],
    extraActions,
    musiccount,
    multimode,
    finding,
    saveable,
    onplay,
    onplayrandom,
    onsave,
    onsaveasgeneral,
    onmulti,
    onfind,
    onduplicate,
    onsort,
  }: {
    source: AnyListen.Player.SourceType
    disabled: boolean
    listinfo: ListInfo
    tracks?: AnyListen.Music.MusicInfo[]
    extraActions?: Snippet
    musiccount: number
    multimode: boolean
    finding: boolean
    saveable?: boolean
    onplay: () => void
    onplayrandom: () => void
    onsave: () => void
    onsaveasgeneral: () => void
    onmulti: () => void
    onfind: () => void
    onduplicate: () => void
    onsort: () => void
  } = $props()

  const downloadTarget = $derived(source === 'local' ? buildDownloadCollectionMetaFromListInfo(listinfo) : null)
  const existingDownloadCol = $derived(
    downloadTarget ? downloadStore.getCollectionDownloadState(downloadTarget.collection.collectionId) : null
  )
  const isSyncedUserCol = $derived(Boolean(downloadTarget?.autoSync && existingDownloadCol?.autoSync))
  const downloadBtnLabel = $derived.by(() => {
    if (!downloadTarget) return ''
    if (downloadTarget.autoSync) {
      return isSyncedUserCol ? $t('download.manage_sync') : $t('download.offline_download')
    }
    return existingDownloadCol ? $t('download.sync_new') : $t('download.download_all')
  })
</script>

<div class="header">
  <div class="left">
    <Image
      src={listinfo.pic}
      fallbackSrcs={tracks.slice(0, 5).map((tr) => tr.meta.picUrl)}
      icon={listinfo.picIcon}
      alt={listinfo.name}
    />
  </div>
  <div class="right">
    <div class="info">
      <p class="eyebrow">
        {$t(source === 'topSongs' ? 'online__type_topSongs' : source === 'local' ? 'library__collection' : 'online__type_songlist')}
      </p>
      <h3 class="title" title={listinfo.name}>{listinfo.name}</h3>
      <div class="info-item">
        <span><SvgIcon name="music" />{$t('library__tracks_count', { count: musiccount })}</span>
        {#if listinfo.playCount}
          <span><SvgIcon name="headphones" />{listinfo.playCount}</span>
        {/if}
        {#if listinfo.createTime}
          <span><SvgIcon name="clock" />{listinfo.createTime}</span>
        {/if}
      </div>
    </div>
    <div class="control-btns">
      <div class="btns">
        <Btn variant="primary" middle disabled={!musiccount || disabled} icontext onclick={onplay}>
          <SvgIcon name="play" />
          {$t('play_all')}
        </Btn>
        <Btn middle disabled={!musiccount || disabled} icontext onclick={onplayrandom}>
          <SvgIcon name="list-random" />
          {$t('play_random')}
        </Btn>
        {#if source !== 'local' && saveable}
          <BtnMerge>
            <Btn middle {disabled} icontext onclick={onsave}>
              <SvgIcon name="favorite_folder" />
              {$t('save_list')}
            </Btn>
            <Dropdown
              aria-label={$t('btn_more')}
              menu={[
                {
                  key: 'save_as_local',
                  disabled,
                  label: $t('save_as_local_list'),
                  icon: 'favorite_folder',
                  onclick: onsaveasgeneral,
                },
              ]}
            >
              {#snippet trigger()}
                <SvgIcon name="more" />
              {/snippet}
            </Dropdown>
          </BtnMerge>
        {/if}
        {#if downloadTarget}
          <Btn
            middle
            active={isSyncedUserCol}
            disabled={disabled || (!tracks.length && !isSyncedUserCol)}
            icontext
            onclick={() => {
              if (!downloadTarget) return
              openCollectionDownloadModal(downloadTarget.collection, tracks, downloadTarget.autoSync)
            }}
          >
            <SvgIcon name="download" />
            {downloadBtnLabel}
          </Btn>
        {/if}
        {#if extraActions}
          {@render extraActions()}
        {/if}
      </div>
      <div class="btns utility-btns">
        <Btn
          active={multimode}
          aria-pressed={multimode}
          icon
          onclick={onmulti}
          aria-label={multimode ? $t('batch_select_exit') : $t('batch_select')}
        >
          <SvgIcon name="multiple" />
        </Btn>
        <Btn
          active={finding}
          aria-pressed={finding}
          icon
          onclick={onfind}
          aria-label={finding ? $t('find_music_exit') : $t('find_music')}
        >
          <SvgIcon name="search" />
        </Btn>
        {#if source === 'local'}
          <Btn disabled={!musiccount} icon onclick={onduplicate} aria-label={$t('duplicate_music')}>
            <SvgIcon name="duplicate" />
          </Btn>
          <Btn disabled={!musiccount} icon onclick={onsort} aria-label={$t('sort_music')}>
            <SvgIcon name="sort" />
          </Btn>
        {/if}
      </div>
    </div>
  </div>
</div>

<style lang="less">
  .header {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    align-items: stretch;
    gap: 16px;
    padding: 16px clamp(14px, 2.5vw, 28px);
    border-bottom: 1px solid var(--journal-line);
    background: var(--journal-paper);
  }

  .left {
    flex: none;
    width: clamp(88px, 13vw, 128px);
    height: clamp(88px, 13vw, 128px);
    overflow: hidden;
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    box-shadow: var(--journal-shadow-sm);

    :global(.pic) {
      border: none;
      border-radius: 0;
    }
  }

  .right {
    display: flex;
    flex: auto;
    min-width: 0;
    flex-flow: column nowrap;
    justify-content: space-between;
    gap: 10px;
  }

  .eyebrow {
    margin: 0 0 3px;
    font-size: 11px;
    font-weight: 650;
    letter-spacing: 0.08em;
    color: var(--journal-accent);
  }

  .title {
    margin: 0;
    font-family: var(--journal-serif);
    font-size: clamp(18px, 2.3vw, 24px);
    font-weight: 700;
    line-height: 1.25;
    color: var(--journal-ink);
    .mixin-ellipsis-1();
  }

  .info-item {
    display: flex;
    flex-flow: row wrap;
    gap: 12px;
    padding-top: 5px;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);

    span {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }

    :global(svg) {
      width: 13px;
      height: 13px;
    }
  }

  .control-btns {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;

    .btns {
      display: flex;
      flex: none;
      flex-flow: row wrap;
      align-items: center;
      gap: 8px;
    }
  }

  @media (max-width: 650px) {
    .header {
      gap: 12px;
      padding: 12px 14px;
    }
    .left {
      width: 72px;
      height: 72px;
    }
  }
</style>
