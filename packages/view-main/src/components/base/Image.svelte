<script lang="ts">
  import { appState } from '@/modules/app/store/state'
  import { settingState } from '@/modules/setting/store/state'
  import { buildUrl } from '@any-listen/web'

  let {
    src,
    alt = 'PIC',
    icon = 'night_landscape',
    width = '100%',
    height = '100%',
    loading = 'lazy',
    decoding = 'async',
    onerror,
  }: {
    src?: string | null
    icon?: string
    alt?: string
    width?: number | string
    height?: number | string
    decoding?: 'async' | 'auto' | 'sync'
    loading?: 'lazy' | 'eager'
    onerror?: () => void
  } = $props()
  let isError = $state(false)

  let derivedSrc = $derived(
    src ? buildUrl(src, settingState.setting['network.proxyAllResources'], appState.proxyServerHost) : undefined
  )
  $effect(() => {
    if (src) isError = false
  })
</script>

{#if derivedSrc && !isError}
  <img
    src={derivedSrc}
    class="pic img"
    {alt}
    referrerpolicy="no-referrer"
    style:width
    style:height
    {loading}
    {decoding}
    onerror={() => {
      isError = true
      onerror?.()
    }}
  />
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
