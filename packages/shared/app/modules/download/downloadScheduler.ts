import {
  computeRetryDelayMs,
  DEFAULT_EMIT_THROTTLE_MS,
  DEFAULT_FOREGROUND_DEFER_MAX_MS,
  DEFAULT_MAX_CONCURRENT,
  DEFAULT_MIN_FREE_DISK_BYTES,
  DEFAULT_RETRY_DELAY_MS,
  DISK_LOW_ERROR_MESSAGE,
  isActiveTaskStatus,
  workerKey,
  type AbortReason,
  type ActiveWorker,
} from './downloadHelpers'
import type { DownloadDependencies, DownloadEventListener } from './types'

export interface DownloadSchedulerOptions {
  deps: DownloadDependencies
  getOverview: (scope: string) => Promise<Koda.DownloadV2.DownloadOverview>
  onDispatchWorker: (worker: ActiveWorker, task: Koda.DownloadV2.DownloadTaskRecord) => Promise<void>
}

export class DownloadScheduler {
  readonly maxConcurrent: number
  readonly retryDelayMs: number
  readonly emitThrottleMs: number
  readonly minFreeDiskBytes: number
  readonly foregroundDeferMaxMs: number

  private readonly deps: DownloadDependencies
  private readonly getOverview: (scope: string) => Promise<Koda.DownloadV2.DownloadOverview>
  private readonly onDispatchWorker: (worker: ActiveWorker, task: Koda.DownloadV2.DownloadTaskRecord) => Promise<void>
  private readonly getFreeDiskBytesFn: () => Promise<number>

  private readonly activeWorkers = new Map<string, ActiveWorker>()
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly progressTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly pendingProgress = new Map<
    string,
    { scope: string; event: Extract<Koda.DownloadV2.DownloadEvent, { type: 'task_progress' }> }
  >()
  private readonly listeners = new Set<DownloadEventListener>()
  private readonly scopeMutationLocks = new Map<string, Promise<void>>()

  private rrCursor = 0
  private pumping = false
  private pumpPending = false
  private pumpWaiters: Array<() => void> = []
  private disposed = false
  private disposeController = new AbortController()

  private foregroundPlaybackActive = false
  private foregroundYieldStartedAt = 0
  private foregroundTimer: ReturnType<typeof setTimeout> | null = null

  constructor(opts: DownloadSchedulerOptions) {
    this.deps = opts.deps
    this.getOverview = opts.getOverview
    this.onDispatchWorker = opts.onDispatchWorker
    this.maxConcurrent = Math.max(1, opts.deps.maxConcurrent ?? DEFAULT_MAX_CONCURRENT)
    this.retryDelayMs = Math.max(0, opts.deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS)
    this.emitThrottleMs = Math.max(0, opts.deps.emitThrottleMs ?? DEFAULT_EMIT_THROTTLE_MS)
    this.minFreeDiskBytes = Math.max(0, opts.deps.minFreeDiskBytes ?? DEFAULT_MIN_FREE_DISK_BYTES)
    this.foregroundDeferMaxMs = Math.max(0, opts.deps.foregroundDeferMaxMs ?? DEFAULT_FOREGROUND_DEFER_MAX_MS)
    this.getFreeDiskBytesFn = opts.deps.getFreeDiskBytes ?? (() => opts.deps.filePool.getFreeDiskBytes())
  }

  isDisposed(): boolean {
    return this.disposed
  }

  getDisposeSignal(): AbortSignal {
    return this.disposeController.signal
  }

  markInitialized(): void {
    this.disposed = false
    this.disposeController = new AbortController()
  }

  runInScope<T>(scope: string, fn: () => Promise<T> | T): Promise<T> {
    return this.deps.runInScope(scope, fn)
  }

  // Serializes DB read-modify-write mutations per scope without blocking pumpOnce claims,
  // pure reads, abort signals, or external I/O.
  withScopeMutationLock<T>(scope: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.scopeMutationLocks.get(scope) ?? Promise.resolve()
    const next = prev.then(() => this.runInScope(scope, fn))
    const tail = next.then(
      () => {},
      () => {}
    )
    this.scopeMutationLocks.set(scope, tail)
    void tail.finally(() => {
      if (this.scopeMutationLocks.get(scope) === tail) {
        this.scopeMutationLocks.delete(scope)
      }
    })
    return next
  }

  onDownloadEvent(listener: DownloadEventListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  notifyForegroundPlaybackActive(active: boolean): void {
    if (this.disposed) return
    if (active) {
      if (!this.foregroundPlaybackActive) {
        this.foregroundPlaybackActive = true
        this.foregroundYieldStartedAt = Date.now()
        this.scheduleForegroundTimer(this.foregroundDeferMaxMs)
      }
      return
    }
    this.foregroundPlaybackActive = false
    this.foregroundYieldStartedAt = 0
    if (this.foregroundTimer) {
      clearTimeout(this.foregroundTimer)
      this.foregroundTimer = null
    }
    void this.pump()
  }

  pump(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    const done = new Promise<void>((resolve) => {
      this.pumpWaiters.push(resolve)
    })
    if (this.pumping) {
      this.pumpPending = true
      return done
    }
    this.pumping = true
    void (async () => {
      try {
        do {
          this.pumpPending = false
          await this.pumpOnce()
        } while (this.pumpPending && !this.disposed)
      } finally {
        this.pumping = false
        this.resolvePumpWaiters()
      }
    })()
    return done
  }

  async pauseTask(scope: string, taskId: string | 'all'): Promise<void> {
    if (taskId === 'all') {
      const initialTasks = await this.runInScope(scope, () => this.deps.db.dlListTasks())
      for (const task of initialTasks) {
        this.clearRetryTimer(scope, task.taskId)
        this.abortWorker(scope, task.taskId, 'pause')
      }
    } else {
      this.clearRetryTimer(scope, taskId)
      this.abortWorker(scope, taskId, 'pause')
    }

    await this.withScopeMutationLock(scope, async () => {
      const tasks = await this.deps.db.dlListTasks()
      const targets = taskId === 'all' ? tasks : tasks.filter((t) => t.taskId === taskId)
      for (const task of targets) {
        if (isActiveTaskStatus(task.status) || task.status === 'waiting_wifi') {
          await this.deps.db.dlUpdateTaskStatus(task.taskId, { status: 'paused' })
          const existing = await this.deps.db.dlGetTrack(task.trackKey)
          const hasValid = existing ? await this.deps.filePool.hasFile('audio', existing.audioFileKey) : false
          for (const colId of task.targetCollections) {
            await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, hasValid ? 'completed' : 'queued')
          }
        }
      }
    })

    await this.syncAccountActiveFlag(scope)
    await this.emitOverviewReset(scope)
  }

  async resumeTask(scope: string, taskId: string | 'all'): Promise<void> {
    const resumedTasks: Koda.DownloadV2.DownloadTaskRecord[] = []
    await this.withScopeMutationLock(scope, async () => {
      const tasks = await this.deps.db.dlListTasks()
      const targets = taskId === 'all' ? tasks : tasks.filter((t) => t.taskId === taskId)
      for (const task of targets) {
        if (task.status === 'paused' || task.status === 'waiting_wifi') {
          await this.deps.db.dlUpdateTaskStatus(task.taskId, { status: 'queued', errorMessage: null })
          resumedTasks.push({ ...task, status: 'queued', errorMessage: null, updatedAt: Date.now() })
        }
      }
    })

    if (resumedTasks.length > 0) {
      await this.deps.filePool.setAccountHasPendingTasks(scope, true)
    }
    if (resumedTasks.length === 1 && taskId !== 'all') {
      this.emitEvent(scope, { type: 'task_updated', task: resumedTasks[0] })
    } else if (resumedTasks.length > 0) {
      await this.emitOverviewReset(scope)
    }
    if (resumedTasks.length > 0) {
      await this.pump()
    }
  }

  async retryTask(scope: string, taskId: string | 'all'): Promise<void> {
    const retriedIds: string[] = []
    await this.withScopeMutationLock(scope, async () => {
      const tasks = await this.deps.db.dlListTasks()
      const targets = taskId === 'all' ? tasks : tasks.filter((t) => t.taskId === taskId)
      for (const task of targets) {
        if (task.status === 'failed') {
          await this.deps.db.dlUpdateTaskStatus(task.taskId, { status: 'queued', errorMessage: null, retryCount: 0 })
          for (const colId of task.targetCollections) {
            await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, 'queued')
          }
          retriedIds.push(task.taskId)
        }
      }
    })

    for (const id of retriedIds) this.clearRetryTimer(scope, id)
    if (retriedIds.length > 0) {
      await this.deps.filePool.setAccountHasPendingTasks(scope, true)
    }
    await this.emitOverviewReset(scope)
    if (retriedIds.length > 0) {
      await this.pump()
    }
  }

  async cancelTask(scope: string, taskId: string | 'all'): Promise<void> {
    if (taskId === 'all') {
      const initialTasks = await this.runInScope(scope, () => this.deps.db.dlListTasks())
      for (const task of initialTasks) {
        this.clearRetryTimer(scope, task.taskId)
        this.abortWorker(scope, task.taskId, 'cancel')
      }
    } else {
      this.clearRetryTimer(scope, taskId)
      this.abortWorker(scope, taskId, 'cancel')
    }

    await this.withScopeMutationLock(scope, async () => {
      const tasks = await this.deps.db.dlListTasks()
      const targets = taskId === 'all' ? tasks : tasks.filter((t) => t.taskId === taskId)
      for (const task of targets) {
        const existing = await this.deps.db.dlGetTrack(task.trackKey)
        const hasValid = existing ? await this.deps.filePool.hasFile('audio', existing.audioFileKey) : false
        for (const colId of task.targetCollections) {
          await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, hasValid ? 'completed' : 'failed')
        }
        await this.deps.db.dlDeleteTask(task.taskId)
      }
    })

    await this.syncAccountActiveFlag(scope)
    await this.emitOverviewReset(scope)
    void this.pump()
  }

  scheduleRetry(scope: string, taskId: string, retryAttempt: number): void {
    if (this.disposed) return
    const key = workerKey(scope, taskId)
    this.clearRetryTimer(scope, taskId)
    const delayMs = computeRetryDelayMs(this.retryDelayMs, retryAttempt)
    const timer = setTimeout(() => {
      this.retryTimers.delete(key)
      void this.pump()
    }, delayMs)
    timer.unref?.()
    this.retryTimers.set(key, timer)
  }

  clearRetryTimer(scope: string, taskId: string): void {
    const key = workerKey(scope, taskId)
    const timer = this.retryTimers.get(key)
    if (timer) {
      clearTimeout(timer)
      this.retryTimers.delete(key)
    }
  }

  abortWorker(scope: string, taskId: string, reason: AbortReason): void {
    const worker = this.activeWorkers.get(workerKey(scope, taskId))
    if (!worker) return
    worker.abortReason = reason
    worker.controller.abort()
  }

  abortWorkersForTrack(scope: string, trackKey: string, reason: AbortReason): void {
    for (const worker of this.activeWorkers.values()) {
      if (worker.scope === scope && worker.trackKey === trackKey) {
        this.clearRetryTimer(scope, worker.taskId)
        worker.abortReason = reason
        worker.controller.abort()
      }
    }
  }

  abortUnlistedWorkers(scope: string, survivingTaskTrackKeys: Set<string>, reason: AbortReason): void {
    for (const worker of this.activeWorkers.values()) {
      if (worker.scope === scope && !survivingTaskTrackKeys.has(worker.trackKey)) {
        this.clearRetryTimer(scope, worker.taskId)
        worker.abortReason = reason
        worker.controller.abort()
      }
    }
  }

  releaseWorkerSlot(key: string): void {
    this.activeWorkers.delete(key)
  }

  async syncAccountActiveFlag(scope: string, excludeWorkerKey?: string): Promise<void> {
    const hasPending = await this.runInScope(scope, async () => {
      const tasks = await this.deps.db.dlListTasks()
      return tasks.some((t) => isActiveTaskStatus(t.status))
    })
    const hasActiveWorker = [...this.activeWorkers.values()].some(
      (w) => w.scope === scope && w.key !== excludeWorkerKey
    )
    await this.deps.filePool.setAccountHasPendingTasks(scope, hasPending || hasActiveWorker)
  }

  emitEvent(scope: string, event: Koda.DownloadV2.DownloadEvent): void {
    if (this.listeners.size === 0 || this.disposed) return
    for (const listener of this.listeners) {
      try {
        listener(scope, event)
      } catch {
        // Isolate faulty event listeners.
      }
    }
  }

  clearPendingProgressForScope(scope: string): void {
    const prefix = `${scope}\0`
    for (const [key, timer] of this.progressTimers.entries()) {
      if (!key.startsWith(prefix)) continue
      clearTimeout(timer)
      this.progressTimers.delete(key)
      this.pendingProgress.delete(key)
    }
  }

  clearPendingProgressForTask(scope: string, taskId: string): void {
    const key = workerKey(scope, taskId)
    const timer = this.progressTimers.get(key)
    if (timer) {
      clearTimeout(timer)
      this.progressTimers.delete(key)
    }
    this.pendingProgress.delete(key)
  }

  emitProgressThrottled(
    scope: string,
    event: Extract<Koda.DownloadV2.DownloadEvent, { type: 'task_progress' }>
  ): void {
    if (this.listeners.size === 0 || this.disposed) return
    const key = workerKey(scope, event.taskId)
    this.pendingProgress.set(key, { scope, event })
    if (this.emitThrottleMs === 0) {
      this.pendingProgress.delete(key)
      this.emitEvent(scope, event)
      return
    }
    if (this.progressTimers.has(key)) return
    const timer = setTimeout(() => {
      this.progressTimers.delete(key)
      const pending = this.pendingProgress.get(key)
      this.pendingProgress.delete(key)
      if (pending) {
        this.emitEvent(pending.scope, pending.event)
      }
    }, this.emitThrottleMs)
    timer.unref?.()
    this.progressTimers.set(key, timer)
  }

  async emitOverviewReset(scope: string): Promise<void> {
    this.clearPendingProgressForScope(scope)
    if (this.listeners.size === 0 || this.disposed) return
    try {
      const overview = await this.getOverview(scope)
      this.emitEvent(scope, { type: 'overview_reset', overview })
    } catch {
      // Avoid breaking scheduler state transitions if listener emission fails.
    }
  }

  dispose(): void {
    this.disposed = true
    this.disposeController.abort()
    if (this.foregroundTimer) {
      clearTimeout(this.foregroundTimer)
      this.foregroundTimer = null
    }
    for (const timer of this.retryTimers.values()) clearTimeout(timer)
    this.retryTimers.clear()
    for (const timer of this.progressTimers.values()) clearTimeout(timer)
    this.progressTimers.clear()
    this.pendingProgress.clear()
    for (const worker of this.activeWorkers.values()) {
      worker.abortReason = 'dispose'
      worker.controller.abort()
    }
    this.listeners.clear()
    this.resolvePumpWaiters()
  }

  private scheduleForegroundTimer(delayMs: number): void {
    if (this.foregroundTimer) clearTimeout(this.foregroundTimer)
    this.foregroundTimer = setTimeout(() => {
      this.foregroundTimer = null
      void this.pump()
    }, delayMs)
    this.foregroundTimer.unref?.()
  }

  private resolvePumpWaiters(): void {
    const waiters = this.pumpWaiters
    this.pumpWaiters = []
    for (const resolve of waiters) resolve()
  }

  private async pumpOnce(): Promise<void> {
    if (this.disposed) return
    if (this.activeWorkers.size >= this.maxConcurrent) return

    if (this.foregroundPlaybackActive) {
      const elapsed = Date.now() - this.foregroundYieldStartedAt
      if (elapsed < this.foregroundDeferMaxMs) {
        if (!this.foregroundTimer) {
          this.scheduleForegroundTimer(this.foregroundDeferMaxMs - elapsed)
        }
        return
      }
    }

    const scopes = this.deps.filePool.getActiveAccounts()
    if (scopes.length === 0) return

    if (await this.isDiskSpaceLow()) {
      await this.pauseAllForLowDisk(scopes)
      return
    }

    while (!this.disposed && this.activeWorkers.size < this.maxConcurrent) {
      const activeScopes = this.deps.filePool.getActiveAccounts()
      if (activeScopes.length === 0) break

      let dispatched = false
      const startIndex = this.rrCursor % activeScopes.length
      for (let offset = 0; offset < activeScopes.length; offset++) {
        const idx = (startIndex + offset) % activeScopes.length
        const scope = activeScopes[idx]
        // Probe 1 Call #1: scan queued tasks without holding scopeMutationLock.
        const tasks = await this.runInScope(scope, () => this.deps.db.dlListTasks())

        const nextTask = tasks.find(
          (t) =>
            t.status === 'queued' &&
            !this.activeWorkers.has(workerKey(scope, t.taskId)) &&
            !this.retryTimers.has(workerKey(scope, t.taskId))
        )

        if (!nextTask) {
          const hasAnyActiveOrQueued = tasks.some(
            (t) => isActiveTaskStatus(t.status) || this.activeWorkers.has(workerKey(scope, t.taskId))
          )
          if (!hasAnyActiveOrQueued) {
            await this.deps.filePool.setAccountHasPendingTasks(scope, false)
          }
          continue
        }

        const key = workerKey(scope, nextTask.taskId)
        const worker: ActiveWorker = {
          key,
          scope,
          taskId: nextTask.taskId,
          trackKey: nextTask.trackKey,
          controller: new AbortController(),
        }
        this.activeWorkers.set(key, worker)
        this.rrCursor = (idx + 1) % activeScopes.length

        // Probe 1 Call #2: claim task and mark resolving/downloading outside scopeMutationLock.
        let claimedTask: Koda.DownloadV2.DownloadTaskRecord | null = null
        try {
          claimedTask = await this.runInScope(scope, async () => {
            const latestTask = (await this.deps.db.dlListTasks()).find((t) => t.taskId === nextTask.taskId)
            if (this.disposed || worker.controller.signal.aborted || !latestTask || latestTask.status !== 'queued') {
              return null
            }
            await this.deps.db.dlUpdateTaskStatus(latestTask.taskId, { status: 'resolving', errorMessage: null })
            for (const colId of latestTask.targetCollections) {
              await this.deps.db.dlUpdateCollectionTrackStatus(colId, latestTask.trackKey, 'downloading')
            }
            return latestTask
          })
        } catch (err) {
          this.activeWorkers.delete(worker.key)
          throw err
        }
        if (!claimedTask) {
          this.activeWorkers.delete(worker.key)
          if (this.disposed) return
          continue
        }
        this.emitEvent(scope, {
          type: 'task_updated',
          task: { ...claimedTask, status: 'resolving', errorMessage: null, updatedAt: Date.now() },
        })
        void this.onDispatchWorker(worker, claimedTask)
        dispatched = true
        break
      }

      if (!dispatched) break
    }
  }

  private async isDiskSpaceLow(): Promise<boolean> {
    try {
      const freeBytes = await this.getFreeDiskBytesFn()
      return Number.isFinite(freeBytes) && freeBytes < this.minFreeDiskBytes
    } catch {
      return false
    }
  }

  private async pauseAllForLowDisk(scopes: string[]): Promise<void> {
    const scopeSet = new Set(scopes)
    for (const worker of this.activeWorkers.values()) {
      scopeSet.add(worker.scope)
      worker.abortReason = 'disk_low'
      worker.controller.abort()
    }
    for (const timer of this.retryTimers.values()) clearTimeout(timer)
    this.retryTimers.clear()

    for (const scope of scopeSet) {
      await this.withScopeMutationLock(scope, async () => {
        const tasks = await this.deps.db.dlListTasks()
        for (const task of tasks) {
          if (isActiveTaskStatus(task.status)) {
            await this.deps.db.dlUpdateTaskStatus(task.taskId, {
              status: 'paused',
              errorMessage: DISK_LOW_ERROR_MESSAGE,
            })
            const existing = await this.deps.db.dlGetTrack(task.trackKey)
            const hasValid = existing ? await this.deps.filePool.hasFile('audio', existing.audioFileKey) : false
            for (const colId of task.targetCollections) {
              await this.deps.db.dlUpdateCollectionTrackStatus(colId, task.trackKey, hasValid ? 'completed' : 'queued')
            }
          }
        }
      })
      await this.syncAccountActiveFlag(scope)
      await this.emitOverviewReset(scope)
    }
  }
}
