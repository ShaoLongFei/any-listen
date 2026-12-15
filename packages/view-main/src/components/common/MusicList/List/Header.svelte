<script lang="ts">
  import Checkbox from '@/components/base/Checkbox.svelte'
  import { t } from '@/plugins/i18n'
  let {
    multimode,
    picwidth,
    selectall,
    onselectall,
    disabledselect,
  }: {
    multimode: boolean
    selectall: boolean
    picwidth: number
    disabledselect?: boolean
    onselectall: (all: boolean) => void
  } = $props()
</script>

<div class="header">
  <div class="num" style={`width:${picwidth}px;`}>
    {#if multimode}
      <Checkbox
        arialabel={$t('select_all')}
        checked={selectall}
        id="music_list_select_all_checkbox"
        disabled={disabledselect}
        onchange={() => {
          onselectall(!selectall)
        }}
      />
    {:else}
      #
    {/if}
  </div>
  <span class="col-name">{$t('music_name')}</span>
  <span class="col-singer">{$t('music_singer')}</span>
  <span class="col-album">{$t('music_album')}</span>
  <span class="col-time">{$t('music_time')}</span>
</div>

<style lang="less">
  .header {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    gap: 10px;
    align-items: center;
    height: 34px;
    padding: 0 clamp(14px, 2.5vw, 28px);
    font-size: 12px;
    font-weight: 500;
    color: var(--journal-muted);
    border-bottom: 1px solid var(--journal-line);

    :global(.checkbox) {
      font-size: 14px;
    }
  }

  .num {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    font-variant-numeric: tabular-nums;
  }

  .col-name {
    flex: auto;
    min-width: 0;
  }

  .col-singer {
    flex: 0 0 22%;
  }

  .col-album {
    flex: 0 0 22%;
  }

  .col-time {
    flex: 0 0 9%;
    text-align: right;
  }

  @container music-list (max-width: 580px) {
    .col-singer,
    .col-album {
      display: none;
    }
    .col-time {
      flex: none;
    }
  }
</style>
