import { extensionEvent } from './event'

export const registerErrorHandler = () => {
  let prevError: Error | null = null
  process.on('uncaughtException', (err) => {
    if (err === prevError) return
    prevError = err
    console.error('[extension-service] uncaughtException:', err)
    extensionEvent.error(err.stack ?? err.message)
  })
  process.on('unhandledRejection', (reason) => {
    const message = reason instanceof Error ? reason.message : String(reason)
    if (import.meta.env.DEV) {
      console.warn('[extension-service] unhandledRejection:', message)
    }
  })
}
