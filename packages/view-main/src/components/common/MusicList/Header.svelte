<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { t } from '@/plugins/i18n'
  import type { ListInfo } from './type'
  import Image from '@/components/base/Image.svelte'
  import Dropdown from '@/components/material/Dropdown.svelte'
  import BtnMerge from '@/components/base/BtnMerge.svelte'
  let {
    source,
    disabled,
    listinfo,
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
</script>

<div class="header">
  <div class="left">
    <Image src={listinfo.pic} icon={listinfo.picIcon} />
  </div>
  <div class="right">
    <div class="info">
      <p class="eyebrow">{$t(source === 'topSongs' ? 'online__type_topSongs' : source === 'local' ? 'library__collection' : 'online__type_songlist')}</p>
      <h3 class="title">{listinfo.name}</h3>
      <div class="info-item">
        <span><SvgIcon name="music" />{$t('library__tracks_count', { count: musiccount })}</span>
        {#if listinfo.playCount}
          <span><SvgIcon name="headphones" />{listinfo.playCount}</span>
        {/if}
      </div>
      {#if listinfo.createTime}
        <div class="info-item">
          <span><SvgIcon name="clock" />{listinfo.createTime}</span>
        </div>
      {/if}
    </div>
    <div class="control-btns">
      <div class="btns">
        <Btn disabled={!musiccount || disabled} icontext onclick={onplay}>
          <SvgIcon name="play" />
          {$t('play_all')}
        </Btn>
        <Btn disabled={!musiccount || disabled} icontext onclick={onplayrandom}>
          <SvgIcon name="list-random" />
          {$t('play_random')}
        </Btn>
        {#if source !== 'local' && saveable}
          <BtnMerge>
            <Btn {disabled} icontext onclick={onsave}>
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
      </div>
      <div class="btns">
        <Btn outline={!multimode} icon onclick={onmulti} aria-label={multimode ? $t('batch_select_exit') : $t('batch_select')}>
          <SvgIcon name="multiple" />
        </Btn>
        <Btn outline={!finding} icon onclick={onfind} aria-label={finding ? $t('find_music_exit') : $t('find_music')}>
          <SvgIcon name="search" />
        </Btn>
        {#if source === 'local'}
          <Btn disabled={!musiccount} outline icon onclick={onduplicate} aria-label={$t('duplicate_music')}>
            <SvgIcon name="duplicate" />
          </Btn>
          <Btn disabled={!musiccount} outline icon onclick={onsort} aria-label={$t('sort_music')}>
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
    padding: var(--ui-space-4) var(--ui-space-5);
    border-bottom: 1px solid var(--color-border);
    background: color-mix(in srgb, var(--color-content-background) 86%, transparent);
  }

  .left {
    flex: none;
    width: clamp(96px, 15vw, 140px);
    height: clamp(96px, 15vw, 140px);
    overflow: hidden;
    border-radius: var(--ui-radius-md);
    box-shadow: 0 4px 14px rgb(0 0 0 / 18%);
  }

  .right {
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    justify-content: space-between;
    padding-top: 2px;
    padding-bottom: 5px;
    padding-left: 15px;
  }

  .eyebrow { margin: 0 0 4px; font-size: 11px; font-weight: 600; letter-spacing: 0.08em; color: var(--color-primary); }
  .right { min-width: 0; }
  .title {
    margin: 0;
    font-size: clamp(18px, 2.5vw, 24px);
    line-height: 1.25;
    .mixin-ellipsis-1();
  }

  // .info {
  // }

  .info-item {
    display: flex;
    flex-flow: row wrap;
    gap: 10px;
    padding-top: 5px;
    font-size: 13px;
    color: var(--color-font-label);

    + .info-item {
      padding-top: 0;
    }

    :global(svg) {
      margin-right: 5px;
    }
  }

  .control-btns {
    display: flex;
    // gap: 10px;
    flex-flow: row wrap;
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    margin-top: 15px;

    .btns {
      display: flex;
      flex: none;
      flex-flow: row nowrap;
      gap: 10px;
    }
    // :global(.btn) {
    //   margin-right: 10px;
    // }
  }
</style>
