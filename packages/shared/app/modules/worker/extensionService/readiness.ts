let resolveReady!: () => void
let rejectReady!: (error: unknown) => void
let ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject })
export const extensionReady = () => ready
export const markExtensionReady = () => resolveReady()
export const failExtensionReady = (error: unknown) => rejectReady(error)
export const resetExtensionReady = () => {
  ready = new Promise<void>((resolve, reject) => { resolveReady = resolve; rejectReady = reject })
}
