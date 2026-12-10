import { onDesconnected, onRelease } from '@/modules/app/shared'
import { extensionEvent } from '@/modules/extension/store/event'
import { extensionState } from '@/modules/extension/store/state'
import { getData } from '@/modules/resource/topSongs/list/actions'
import { settingEvent } from '@/modules/setting/store/event'
import { settingState } from '@/modules/setting/store/state'
import { topSongsDetail } from '@/shared/ipc/resource'

import { claimFirstTrack } from '../preparation'

export function initChartPreparation() {
  let connected = false
  let revision = 0
  let timer: number | undefined
  let running = false
  const claims = new Map<string, { id: string; release: () => void }>()
  const enabled = () => connected && settingState.setting['player.audioPrefetch'] && settingState.setting['onlineResource.enable']
  const clear = () => {
    for (const claim of claims.values()) claim.release()
    claims.clear()
  }
  async function scan() {
    if (running || !enabled()) return
    const rev = revision
    running = true
    const seen = new Set<string>()
    try {
      for (const { extensionId, id: source } of extensionState.resourceList.resources.topSongs ?? []) {
        const charts = await getData(extensionId, source).catch(() => [])
        for (const { id } of charts) {
          if (rev !== revision) return
          const key = 'chart:' + [extensionId, source, id].map(encodeURIComponent).join(':')
          const first = await topSongsDetail({ extensionId, source, id, date: '', page: 1, limit: 1 })
            .then((r) => r.list[0])
            .catch(() => undefined)
          if (rev !== revision) return
          if (!first || first.isLocal) continue
          seen.add(key)
          if (claims.get(key)?.id !== first.id) {
            claims.get(key)?.release()
            const release = claimFirstTrack(key, first)
            if (release) claims.set(key, { id: first.id, release })
          }
        }
        if (rev !== revision) return
      }
      if (rev === revision)
        for (const [key, claim] of claims) {
          if (!seen.has(key)) {
            claim.release()
            claims.delete(key)
          }
        }
    } finally {
      running = false
      if (enabled())
        timer = window.setTimeout(
          () => {
            void scan()
          },
          rev === revision ? 6 * 3600_000 : 500
        )
    }
  }
  function refresh() {
    revision++
    clearTimeout(timer)
    if (!enabled()) clear()
    else if (!running)
      timer = window.setTimeout(() => {
        void scan()
      }, 500)
  }

  extensionEvent.on('resourceListUpdated', refresh)
  settingEvent.on('updated', (keys) => {
    if (keys.includes('player.playQuality')) clear()
    if (keys.includes('player.audioPrefetch') || keys.includes('onlineResource.enable') || keys.includes('player.playQuality'))
      refresh()
  })
  onDesconnected(() => {
    connected = false
    refresh()
  })
  settingEvent.on('inited', () => {
    connected = true
    refresh()
  })
  onRelease(() => {
    connected = false
    refresh()
  })
  refresh()
}
