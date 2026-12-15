<script lang="ts">
  import { t } from '@/plugins/i18n'
  import Image from '@/components/base/Image.svelte'
  import { scrollListTo } from '@/modules/app/store/action'
  import { setShowPlayDetail } from '@/modules/playDetail/store/commit'
  import { musicInfo } from '@/modules/player/reactive.svelte'
  import { playerState } from '@/modules/player/store/state'
  let pic = $derived($musicInfo.pic)
</script>

<div class="container">
  <button
    type="button"
    aria-label={$t('settings.play_detail')}
    class="btn"
    onclick={() => {
      setShowPlayDetail(true)
    }}
    oncontextmenu={(event) => {
      event.preventDefault()
      let mInfo = playerState.playMusicInfo
      if (!mInfo) return
      scrollListTo(mInfo.listId, mInfo.source, mInfo.musicInfo)
    }}
  >
    <Image decoding="auto" loading="eager" src={pic} alt={$musicInfo.name || $t('journal.idle')} />
  </button>
</div>

<style lang="less">
  .container {
    flex: none;
    width: 48px;
    height: 48px;

    @media (max-width: 650px) {
      width: 38px;
      height: 38px;
    }
  }

  .btn {
    display: block;
    width: 100%;
    height: 100%;
    padding: 0;
    cursor: pointer;
    background: none;
    border: none;
    border-radius: var(--journal-radius-sm);
    transition: opacity 0.16s ease, transform 0.16s ease;

    &:hover {
      opacity: 0.85;
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }
</style>
