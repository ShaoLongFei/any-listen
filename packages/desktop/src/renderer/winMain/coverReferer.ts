import { getCoverCdnHeaders } from '@koda/common/coverUrl'

export interface CoverRefererHeaderDetails {
  readonly url: string
  readonly resourceType?: string
  readonly requestHeaders: Record<string, string>
}

/**
 * Injects matching platform `Referer` headers for known cover CDNs on Electron image requests
 * so renderer `<img>` loads match server-side `defaultProbeCoverUrl` probing behavior.
 */
export const applyDesktopCoverRefererHeaders = (
  details: CoverRefererHeaderDetails
): Record<string, string> | null => {
  if (details.resourceType && details.resourceType !== 'image') return null
  const cdnHeaders = getCoverCdnHeaders(details.url)
  if (!cdnHeaders.Referer) return null

  const nextHeaders: Record<string, string> = {}
  for (const [key, value] of Object.entries(details.requestHeaders)) {
    if (key.toLowerCase() === 'referer') continue
    nextHeaders[key] = value
  }
  nextHeaders.Referer = cdnHeaders.Referer
  return nextHeaders
}

const installedSessions = new WeakSet<Electron.Session>()

export const installDesktopCoverRefererHook = (ses: Electron.Session): void => {
  if (installedSessions.has(ses)) return
  installedSessions.add(ses)

  ses.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
    const updated = applyDesktopCoverRefererHeaders(details)
    if (updated) {
      callback({ requestHeaders: updated })
      return
    }
    callback({ requestHeaders: details.requestHeaders })
  })
}
