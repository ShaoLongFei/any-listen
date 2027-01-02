const root = typeof window !== 'undefined' ? window : globalThis

export const getNow =
  typeof performance == 'object' && typeof performance.now === 'function'
    ? performance.now.bind(performance)
    : Date.now.bind(Date)

export class TimeoutTools {
  constructor(thresholdTime = 80) {
    this.setTimeout = root.setTimeout.bind(root)
    this.clearTimeout = root.clearTimeout.bind(root)
    this.nextTick =
      typeof root.requestAnimationFrame === 'function'
        ? root.requestAnimationFrame.bind(root)
        : (cb) => root.setTimeout(cb, 16)
    this.cancelNextTick =
      typeof root.cancelAnimationFrame === 'function'
        ? root.cancelAnimationFrame.bind(root)
        : root.clearTimeout.bind(root)
    this.invokeTime = 0
    this.animationFrameId = null
    this.timeoutId = null
    this.callback = null
    this.thresholdTime = thresholdTime
  }

  run() {
    this.animationFrameId = this.nextTick(() => {
      this.animationFrameId = null
      let diff = this.invokeTime - getNow()
      // console.log('diff', diff)
      if (diff > 0) {
        if (diff < this.thresholdTime) return this.run()
        // console.log('run timeout', diff, diff - this.thresholdTime)
        this.timeoutId = this.setTimeout(() => {
          this.timeoutId = null
          this.run()
        }, diff - this.thresholdTime)
        return this.timeoutId
      }

      // console.log('diff', diff)
      this.callback(diff)
    })
  }

  start(callback = () => {}, timeout = 0) {
    // console.log(timeout)
    this.callback = callback
    this.invokeTime = getNow() + timeout

    this.run()
  }

  clear() {
    if (this.animationFrameId) {
      this.cancelNextTick(this.animationFrameId)
      this.animationFrameId = null
    }
    if (this.timeoutId) {
      this.clearTimeout(this.timeoutId)
      this.timeoutId = null
    }
  }
}
