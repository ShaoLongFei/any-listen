export interface DesktopSessionEventLike {
  sender?: unknown
  senderFrame?: unknown
}

export interface DesktopMainWebContentsLike {
  mainFrame?: unknown
}

export function assertDesktopMainSession(
  event: DesktopSessionEventLike,
  getMainWebContents: () => DesktopMainWebContentsLike | null | undefined
): void {
  const main = getMainWebContents()
  if (!main || !event.sender || event.sender !== main || event.senderFrame !== main.mainFrame) {
    throw new Error('Forbidden')
  }
}
