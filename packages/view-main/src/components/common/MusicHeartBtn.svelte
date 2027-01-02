<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { addListMusics, removeListMusics } from '@/modules/musicLibrary/actions'
  import { musicLibraryEvent } from '@/modules/musicLibrary/store/event'
  import { checkCollectMusic } from '@/modules/player/store/actions'
  import { t } from '@/plugins/i18n'
  import { LIST_IDS } from '@koda/common/constants'
  import { onMount } from 'svelte'

  let {
    musicinfo,
    min = false,
    link = false,
  }: {
    musicinfo?: Koda.Music.MusicInfo | null
    min?: boolean
    link?: boolean
  } = $props()

  let loved = $state(false)
  let pending = $state(false)
  let checkSeq = 0

  const handleLoveListChange = async (info?: Koda.Music.MusicInfo | null) => {
    const seq = ++checkSeq
    if (!info) {
      loved = false
      return
    }
    const nextLoved = await checkCollectMusic(info)
    if (seq !== checkSeq) return
    loved = nextLoved
  }

  $effect(() => {
    void handleLoveListChange(musicinfo)
  })

  onMount(() => {
    return musicLibraryEvent.on('listMusicChanged', (ids) => {
      if (!ids.includes(LIST_IDS.LOVE)) return
      void handleLoveListChange(musicinfo)
    })
  })
</script>

<div class="music-heart-btn" class:loved class:unloved={!loved}>
  <Btn
    onclick={async (evt) => {
      evt.stopPropagation()
      if (!musicinfo || pending) return
      pending = true
      try {
        if (loved) {
          await removeListMusics(LIST_IDS.LOVE, [musicinfo.id])
        } else {
          await addListMusics(LIST_IDS.LOVE, [musicinfo])
        }
      } finally {
        pending = false
      }
    }}
    disabled={pending}
    {min}
    {link}
    icon
    aria-pressed={loved}
    aria-label={loved ? $t('music_unlove') : $t('music_love')}
  >
    <SvgIcon name={loved ? 'love-filled' : 'love'} />
  </Btn>
</div>

<style lang="less">
  .music-heart-btn {
    display: inline-flex;

    &.loved :global(.btn) {
      color: var(--journal-accent);
    }

    &.unloved :global(.btn) {
      color: var(--journal-muted);
      &:hover {
        color: var(--journal-accent);
      }
    }
  }
</style>
