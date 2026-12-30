<script lang="ts">
  import { untrack } from 'svelte'
  import { t } from '@/plugins/i18n'
  import { sizeFormate } from '@/shared'
  import Btn from '@/components/base/Btn.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { showSimpleConfirmModal } from '@/components/apis/dialog'
  import { showNotify } from '@/components/apis/notify'
  import {
    cancelTask,
    formatDownloadQualityBadge,
    pauseTask,
    resumeTask,
    retryTask,
  } from '@/modules/download/actions'
  import { downloadStore } from '@/modules/download/store.svelte'

  type TaskGroupKey = 'active' | 'waiting' | 'paused' | 'failed'

  const GROUP_LABEL_KEY: Record<
    TaskGroupKey,
    'download.queue.group_active' | 'download.queue.group_waiting' | 'download.queue.group_paused' | 'download.queue.group_failed'
  > = {
    active: 'download.queue.group_active',
    waiting: 'download.queue.group_waiting',
    paused: 'download.queue.group_paused',
    failed: 'download.queue.group_failed',
  }

  const STATUS_LABEL_KEY: Record<
    AnyListen.DownloadV2.DownloadTaskStatus,
    | 'download.queue.status_downloading'
    | 'download.queue.status_resolving'
    | 'download.queue.status_queued'
    | 'download.queue.status_waiting_wifi'
    | 'download.queue.status_paused'
    | 'download.queue.status_failed'
  > = {
    downloading: 'download.queue.status_downloading',
    resolving: 'download.queue.status_resolving',
    queued: 'download.queue.status_queued',
    waiting_wifi: 'download.queue.status_waiting_wifi',
    paused: 'download.queue.status_paused',
    failed: 'download.queue.status_failed',
  }

  let busyAction = $state<string | null>(null)
  let taskSpeeds = $state.raw<Record<string, number>>({})
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const speedSamples = new Map<string, { bytes: number; ts: number; speed: number }>()

  const tasks = $derived(downloadStore.overview.tasks)

  const groupedTasks = $derived.by(() => {
    const active: AnyListen.DownloadV2.DownloadTaskRecord[] = []
    const waiting: AnyListen.DownloadV2.DownloadTaskRecord[] = []
    const paused: AnyListen.DownloadV2.DownloadTaskRecord[] = []
    const failed: AnyListen.DownloadV2.DownloadTaskRecord[] = []

    for (const task of tasks) {
      if (task.status === 'downloading' || task.status === 'resolving') active.push(task)
      else if (task.status === 'queued' || task.status === 'waiting_wifi') waiting.push(task)
      else if (task.status === 'paused') paused.push(task)
      else failed.push(task)
    }

    const groups: Array<{ key: TaskGroupKey; items: AnyListen.DownloadV2.DownloadTaskRecord[] }> = [
      { key: 'active', items: active },
      { key: 'waiting', items: waiting },
      { key: 'paused', items: paused },
      { key: 'failed', items: failed },
    ]
    return groups.filter((group) => group.items.length > 0)
  })

  const canPauseAll = $derived(
    tasks.some((task) => task.status === 'downloading' || task.status === 'resolving' || task.status === 'queued' || task.status === 'waiting_wifi')
  )
  const canResumeAll = $derived(tasks.some((task) => task.status === 'paused' || task.status === 'waiting_wifi'))
  const canRetryAllFailed = $derived(tasks.some((task) => task.status === 'failed'))

  $effect(() => {
    const snapshot = tasks
    untrack(() => {
      const now = Date.now()
      const alive = new Set<string>()
      const nextSpeeds: Record<string, number> = {}

      for (const task of snapshot) {
        if (task.status !== 'downloading') continue
        alive.add(task.taskId)
        const prev = speedSamples.get(task.taskId)
        if (!prev) {
          speedSamples.set(task.taskId, { bytes: task.progressBytes, ts: now, speed: 0 })
          continue
        }
        const dtSec = (now - prev.ts) / 1000
        if (dtSec >= 0.15) {
          const delta = Math.max(0, task.progressBytes - prev.bytes)
          const instant = delta / dtSec
          const smoothed = prev.speed > 0 ? prev.speed * 0.6 + instant * 0.4 : instant
          speedSamples.set(task.taskId, { bytes: task.progressBytes, ts: now, speed: smoothed })
          if (smoothed > 0) nextSpeeds[task.taskId] = smoothed
        } else if (prev.speed > 0) {
          nextSpeeds[task.taskId] = prev.speed
        }
      }

      for (const id of speedSamples.keys()) {
        if (!alive.has(id)) speedSamples.delete(id)
      }
      taskSpeeds = nextSpeeds
    })
  })

  const runAction = async (key: string, fn: () => Promise<void>) => {
    if (busyAction) return
    busyAction = key
    try {
      await fn()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      showNotify($t('download.error_failed', { err: msg }))
    } finally {
      busyAction = null
    }
  }

  const handleCancelAll = async () => {
    if (!tasks.length || busyAction) return
    const confirmed = await showSimpleConfirmModal(
      $t('download.actions.cancel_all_confirm', { count: tasks.length }),
      { cancelBtn: $t('btn_cancel'), confirmBtn: $t('btn_confirm') }
    )
    if (!confirmed) return
    await runAction('cancel-all', () => cancelTask('all'))
  }

  const getProgressPercent = (task: AnyListen.DownloadV2.DownloadTaskRecord): number | null => {
    if (task.totalBytes <= 0) return null
    return Math.min(100, Math.round((task.progressBytes / task.totalBytes) * 100))
  }
</script>

<div class="queue-tab">
  {#if tasks.length > 0}
    <div class="toolbar">
      <Btn middle icontext disabled={!canPauseAll || Boolean(busyAction)} onclick={() => void runAction('pause-all', () => pauseTask('all'))}>
        <SvgIcon name="pause" />
        {$t('download.actions.pause_all')}
      </Btn>
      <Btn middle icontext disabled={!canResumeAll || Boolean(busyAction)} onclick={() => void runAction('resume-all', () => resumeTask('all'))}>
        <SvgIcon name="play" />
        {$t('download.actions.resume_all')}
      </Btn>
      <Btn middle icontext disabled={!canRetryAllFailed || Boolean(busyAction)} onclick={() => void runAction('retry-all', () => retryTask('all'))}>
        <SvgIcon name="refresh" />
        {$t('download.actions.retry_all_failed')}
      </Btn>
      <Btn variant="danger" middle icontext disabled={Boolean(busyAction)} onclick={handleCancelAll}>
        <SvgIcon name="cancel" />
        {$t('download.actions.cancel_all')}
      </Btn>
    </div>

    <div class="groups-scroll">
      {#each groupedTasks as group (group.key)}
        <section class="task-group" aria-labelledby={`dl-group-${group.key}`}>
          <h2 id={`dl-group-${group.key}`} class="group-title">
            {$t(GROUP_LABEL_KEY[group.key])}
            <span class="group-count">{group.items.length}</span>
          </h2>

          <div class="task-list" role="list">
            {#each group.items as task (task.taskId)}
              {@const pct = getProgressPercent(task)}
              {@const speed = taskSpeeds[task.taskId] ?? 0}
              <div class="task-row" role="listitem">
                <div class="task-main">
                  <div class="task-top">
                    <span class="task-name" title={task.name}>{task.name}</span>
                    {#if task.singer}
                      <span class="task-singer" title={task.singer}>{task.singer}</span>
                    {/if}
                    <span class="quality-badge">{formatDownloadQualityBadge(task.requestedQuality)}</span>
                    {#if task.status === 'queued' && task.retryCount > 0}
                      <span class="status-badge status-retrying">{$t('download.queue.status_retrying', { attempt: task.retryCount, max: 3 })}</span>
                    {:else}
                      <span class={`status-badge status-${task.status}`}>{$t(STATUS_LABEL_KEY[task.status])}</span>
                    {/if}
                  </div>

                  <div class="progress-row">
                    <div class="progress-track" aria-hidden="true">
                      {#if pct != null}
                        <div class="progress-fill" class:failed={task.status === 'failed'} style:width={`${pct}%`}></div>
                      {:else if task.status === 'resolving' || task.status === 'downloading'}
                        <div class="progress-fill indeterminate"></div>
                      {/if}
                    </div>
                    <span class="progress-meta">
                      {#if task.totalBytes > 0}
                        {sizeFormate(task.progressBytes)} / {sizeFormate(task.totalBytes)}
                        {#if pct != null}
                          <span class="pct">({pct}%)</span>
                        {/if}
                      {:else if task.progressBytes > 0}
                        {sizeFormate(task.progressBytes)}
                      {/if}
                      {#if task.status === 'downloading' && speed > 0}
                        <span class="speed">{$t('download.queue.speed', { speed: sizeFormate(speed) })}</span>
                      {/if}
                    </span>
                  </div>

                  {#if task.status === 'failed' && task.errorMessage}
                    <p class="error-msg">{task.errorMessage}</p>
                  {/if}
                </div>

                <div class="task-actions">
                  {#if task.status === 'downloading' || task.status === 'resolving' || task.status === 'queued' || task.status === 'waiting_wifi'}
                    <Btn
                      icon
                      min
                      variant="ghost"
                      disabled={Boolean(busyAction)}
                      title={$t('download.actions.pause')}
                      aria-label={$t('download.actions.pause')}
                      onclick={() => void runAction(`pause:${task.taskId}`, () => pauseTask(task.taskId))}
                    >
                      <SvgIcon name="pause" />
                    </Btn>
                  {/if}
                  {#if task.status === 'paused' || task.status === 'waiting_wifi'}
                    <Btn
                      icon
                      min
                      variant="ghost"
                      disabled={Boolean(busyAction)}
                      title={$t('download.actions.resume')}
                      aria-label={$t('download.actions.resume')}
                      onclick={() => void runAction(`resume:${task.taskId}`, () => resumeTask(task.taskId))}
                    >
                      <SvgIcon name="play" />
                    </Btn>
                  {/if}
                  {#if task.status === 'failed'}
                    <Btn
                      icon
                      min
                      variant="ghost"
                      disabled={Boolean(busyAction)}
                      title={$t('download.actions.retry')}
                      aria-label={$t('download.actions.retry')}
                      onclick={() => void runAction(`retry:${task.taskId}`, () => retryTask(task.taskId))}
                    >
                      <SvgIcon name="refresh" />
                    </Btn>
                  {/if}
                  <Btn
                    icon
                    min
                    variant="ghost"
                    disabled={Boolean(busyAction)}
                    title={$t('download.actions.cancel')}
                    aria-label={$t('download.actions.cancel')}
                    onclick={() => void runAction(`cancel:${task.taskId}`, () => cancelTask(task.taskId))}
                  >
                    <SvgIcon name="cancel" />
                  </Btn>
                </div>
              </div>
            {/each}
          </div>
        </section>
      {/each}
    </div>
  {:else}
    <div class="empty-state">
      <div class="empty-icon" aria-hidden="true">
        <SvgIcon name="download" />
      </div>
      <h2>{$t('download.empty.queue_title')}</h2>
      <p>{$t('download.empty.queue_desc')}</p>
    </div>
  {/if}
</div>

<style lang="less">
  .queue-tab {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
  }

  .toolbar {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 12px clamp(14px, 2.5vw, 28px);
    border-bottom: 1px solid var(--journal-line);
    background: var(--journal-paper);
  }

  .groups-scroll {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    padding: 14px clamp(14px, 2.5vw, 28px) 28px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .task-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .group-title {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: 12px;
    font-weight: 650;
    letter-spacing: 0.06em;
    color: var(--journal-muted);
  }

  .group-count {
    font-variant-numeric: tabular-nums;
    opacity: 0.85;
  }

  .task-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .task-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
  }

  .task-main {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    flex-direction: column;
    gap: 6px;
  }

  .task-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    min-width: 0;
  }

  .task-name {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--journal-ink);
    .mixin-ellipsis-1();
    max-width: 45%;
  }

  .task-singer {
    font-size: 12.5px;
    color: var(--journal-muted);
    .mixin-ellipsis-1();
    max-width: 28%;
  }

  .quality-badge,
  .status-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    font-size: 11px;
    font-weight: 600;
    border-radius: var(--journal-radius-xs);
    white-space: nowrap;
  }

  .quality-badge {
    color: var(--journal-ink);
    background: var(--journal-paper);
    border: 1px solid var(--journal-line);
    font-variant-numeric: tabular-nums;
  }

  .status-badge {
    color: var(--journal-muted);
    background: var(--journal-side);
    border: 1px solid var(--journal-line);

    &.status-downloading,
    &.status-resolving {
      color: var(--journal-accent);
      background: var(--journal-wash);
      border-color: color-mix(in srgb, var(--journal-accent) 32%, var(--journal-line));
    }

    &.status-retrying {
      color: var(--journal-warning, #b7791f);
      background: color-mix(in srgb, var(--journal-warning, #b7791f) 10%, var(--journal-surface));
      border-color: color-mix(in srgb, var(--journal-warning, #b7791f) 36%, var(--journal-line));
    }

    &.status-failed {
      color: var(--journal-danger);
      background: color-mix(in srgb, var(--journal-danger) 10%, var(--journal-surface));
      border-color: color-mix(in srgb, var(--journal-danger) 38%, var(--journal-line));
    }
  }

  .progress-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }

  .progress-track {
    position: relative;
    flex: 1 1 180px;
    height: 5px;
    border-radius: 999px;
    background: var(--journal-wash);
    overflow: hidden;
  }

  .progress-fill {
    height: 100%;
    border-radius: 999px;
    background: var(--journal-accent);
    transition: width 0.2s ease;

    &.failed {
      background: var(--journal-danger);
    }

    &.indeterminate {
      position: absolute;
      width: 38%;
      animation: dl-indeterminate 1.2s ease-in-out infinite;
    }
  }

  @keyframes dl-indeterminate {
    0% {
      transform: translateX(-100%);
    }
    100% {
      transform: translateX(300%);
    }
  }

  .progress-meta {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
    min-width: 80px;
    justify-content: flex-end;
  }

  .speed {
    color: var(--journal-accent);
    font-weight: 600;
  }

  .error-msg {
    margin: 0;
    font-size: 12px;
    line-height: 1.4;
    color: var(--journal-danger);
  }

  .task-actions {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
  }

  .empty-state {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 48px 24px;
    text-align: center;
    color: var(--journal-muted);

    h2 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: 17px;
      font-weight: 650;
      color: var(--journal-ink);
    }

    p {
      margin: 0;
      max-width: 360px;
      font-size: 13px;
      line-height: 1.5;
    }

    :global(svg) {
      width: 28px;
      height: 28px;
      opacity: 0.55;
    }
  }

  .empty-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    background: var(--journal-wash-soft);
    border: 1px solid var(--journal-line);
    color: var(--journal-accent);
  }

  @media (prefers-reduced-motion: reduce) {
    .progress-fill.indeterminate {
      animation: none;
      width: 60%;
      transform: none;
    }
  }
</style>
