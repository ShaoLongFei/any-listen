<script lang="ts">
  import { t } from '@/plugins/i18n'
  import CoverDetailToggle from '@/components/common/CoverDetailToggle.svelte'
  import { scrollListTo } from '@/modules/app/store/action'
  import { setShowPlayDetail } from '@/modules/playDetail/store/commit'
  import { playerState } from '@/modules/player/store/state'
</script>

<CoverDetailToggle
  direction="up"
  ariaLabel={$t('settings.play_detail')}
  onclick={() => {
    setShowPlayDetail(true)
  }}
  oncontextmenu={(event) => {
    event.preventDefault()
    let mInfo = playerState.playMusicInfo
    if (!mInfo) return
    scrollListTo(mInfo.listId, mInfo.source, mInfo.musicInfo)
  }}
/>
