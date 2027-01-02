import { mount, tick, unmount } from 'svelte'

import { onDesconnected } from '@/modules/app/shared'

export const showMusicCommentModal = async (
  musicInfo: Koda.Music.MusicInfo,
  onrefresh?: () => Koda.Music.MusicInfo | null
) => {
  const App = (await import('./App.svelte')).default
  let cleanedUp = false
  let unsub: (() => void) | null = null
  const cleanup = () => {
    if (cleanedUp) return
    cleanedUp = true
    unsub?.()
    unsub = null
    void unmount(app, { outro: true })
  }
  const app = mount(App, {
    target: document.getElementById('root')!,
    props: {
      onafterleave() {
        cleanup()
      },
    },
  })
  unsub = onDesconnected(() => {
    cleanup()
  })
  void tick().then(() => {
    if (cleanedUp) return
    app.show(musicInfo, onrefresh ?? (() => null))
  })
}
