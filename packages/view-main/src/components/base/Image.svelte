<script lang="ts">
  import { appState } from '@/modules/app/store/state'
  import { settingState } from '@/modules/setting/store/state'

  import { buildImageAttempts } from './imageRetry'

  let {
    src,
    fallbackSrcs = [],
    alt = 'PIC',
    icon = 'night_landscape',
    width = '100%',
    height = '100%',
    loading = 'lazy',
    decoding = 'async',
    onerror,
  }: {
    src?: string | null
    fallbackSrcs?: readonly (string | null | undefined)[]
    icon?: string
    alt?: string
    width?: number | string
    height?: number | string
    decoding?: 'async' | 'auto' | 'sync'
    loading?: 'lazy' | 'eager'
    onerror?: () => void
  } = $props()

  let attemptIndex = $state(0)
  let waitingRetry = $state(false)
  let isError = $state(false)
  let retryTimer: ReturnType<typeof setTimeout> | null = null

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  let attempts = $derived.by(() =>
    buildImageAttempts(src, fallbackSrcs, {
      enableProxy: settingState.setting['network.proxyAllResources'],
      proxyServerHost: appState.proxyServerHost,
      isWeb: Boolean(import.meta.env.VITE_IS_WEB),
    })
  )

  let attemptsSignature = $derived(attempts.map((a) => `${a.url}@${a.delayMs}`).join('\n'))

  let lastSignature = ''
  $effect.pre(() => {
    const sig = attemptsSignature
    if (sig !== lastSignature) {
      lastSignature = sig
      clearRetryTimer()
      attemptIndex = 0
      waitingRetry = false
      isError = false
    }
    return () => {
      clearRetryTimer()
    }
  })

  let activeAttempt = $derived(attempts[attemptIndex] ?? null)

  const handleImgError = () => {
    clearRetryTimer()
    const nextIdx = attemptIndex + 1
    if (nextIdx >= attempts.length) {
      isError = true
      waitingRetry = false
      onerror?.()
      return
    }
    const nextAttempt = attempts[nextIdx]
    if (nextAttempt.delayMs > 0) {
      waitingRetry = true
      retryTimer = setTimeout(() => {
        retryTimer = null
        attemptIndex = nextIdx
        waitingRetry = false
      }, nextAttempt.delayMs)
    } else {
      attemptIndex = nextIdx
    }
  }
</script>

{#if activeAttempt && !isError && !waitingRetry}
  {#key `${attemptIndex}:${activeAttempt.url}`}
    <img
      src={activeAttempt.url}
      class="pic img"
      {alt}
      referrerpolicy="no-referrer"
      style:width
      style:height
      {loading}
      {decoding}
      onerror={handleImgError}
    />
  {/key}
{:else}
  <div style:width style:height class="pic empty-pic" role="img" aria-label={alt}>
    <svg version="1.1" viewBox="0 0 192 192" width="54%" aria-hidden="true">
      <use xlink:href={`#icon-${icon}`} />
    </svg>
  </div>
{/if}

<style lang="less">
  .img {
    display: block;
    aspect-ratio: 1;
    object-fit: cover;
    background-color: var(--journal-wash-soft);
    border: 1px solid color-mix(in srgb, var(--journal-ink) 8%, transparent);
    border-radius: var(--journal-radius-sm);
  }
  .empty-pic {
    display: flex;
    align-items: center;
    justify-content: center;
    aspect-ratio: 1;
    color: var(--journal-muted);
    user-select: none;
    background-color: var(--journal-wash-soft);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);

    svg {
      opacity: 0.58;
    }
  }
</style>
