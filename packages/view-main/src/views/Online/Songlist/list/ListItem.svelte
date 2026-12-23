<script lang="ts">
  import { link } from '@/plugins/routes'
  import { t } from '@/plugins/i18n'
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import type { SourceType } from '../../shared.svelte'
  import { buildSonglistDetailUrl } from '../../Songlist/shared.svelte'
  import { previewSonglist } from '@/modules/resource/songlist/detail/actions'
  import { playOnlineList } from '@/modules/player/store/actions'
  import { showNotify } from '@/components/apis/notify'

  let { item, sId, source }: { item: AnyListen.Resource.SongListItem; sId: string; source?: SourceType } = $props()
  let url = $derived.by(() => buildSonglistDetailUrl({ id: item.id, sid: sId }))
  let playing = $state(false)

  const handlePlay = async () => {
    if (!source || playing) return
    playing = true
    try {
      const list = await previewSonglist(source.extensionId, source.id, item.id, 10000)
      if (!list.length) throw new Error('empty')
      await playOnlineList(item.id, list, 0, 'songlist', { extensionId: source.extensionId, source: source.id }, true)
    } catch {
      showNotify($t('list_error'))
    } finally {
      playing = false
    }
  }
</script>

<li>
  <div class="card-wrap">
    <a class="list-item" href={url.url} {@attach link()}>
      <div class="image">
        <Image src={item.img} alt={item.name} />
      </div>
      <div class="desc">
        <h4 title={item.name}>{item.name}</h4>
        <div class="meta-row">
          {#if item.author}
            <p class="author">{item.author}</p>
          {/if}
          {#if item.time}
            <p class="time">{item.time}</p>
          {/if}
          {#if item.total != null || item.play_count != null}
            <div class="songlist-info">
              {#if item.total != null}
                <span><SvgIcon name="music" />{item.total}</span>
              {/if}
              {#if item.play_count != null}
                <span><SvgIcon name="headphones" />{item.play_count}</span>
              {/if}
            </div>
          {/if}
        </div>
      </div>
    </a>
    {#if source}
      <button
        type="button"
        class="quick-play-btn"
        disabled={playing}
        aria-label={`${$t('play_all')} ${item.name}`}
        title={$t('play_all')}
        onclick={() => {
          void handlePlay()
        }}
      >
        <SvgIcon name="play" />
      </button>
    {/if}
  </div>
</li>

<style lang="less">
  li {
    min-width: 0;
  }

  .card-wrap {
    position: relative;

    &:hover .quick-play-btn,
    &:focus-within .quick-play-btn {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .quick-play-btn {
    position: absolute;
    right: 8px;
    top: 8px;
    z-index: 2;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 1px solid var(--journal-line-strong);
    border-radius: 50%;
    background: var(--journal-paper);
    color: var(--journal-ink);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14);
    cursor: pointer;
    opacity: 0;
    transform: translateY(2px);
    transition: opacity 0.16s ease, transform 0.16s ease, background-color 0.16s ease, color 0.16s ease;

    &:hover:not(:disabled) {
      background: var(--journal-accent);
      border-color: var(--journal-accent);
      color: var(--journal-accent-ink);
    }

    &:disabled {
      opacity: 0.6;
      cursor: wait;
    }

    :global(svg) {
      width: 14px;
      height: 14px;
      margin-left: 1px;
    }
  }

  .list-item {
    display: grid;
    gap: 8px;
    text-decoration: none;
    color: var(--journal-ink);
    border-radius: var(--journal-radius-sm);

    &:hover {
      h4 {
        color: var(--journal-accent);
      }
      .image {
        border-color: var(--journal-line-strong);
      }
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .image {
    aspect-ratio: 1;
    overflow: hidden;
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    background: var(--journal-surface);
    transition: border-color 0.16s ease;

    :global(.pic) {
      border: none;
      border-radius: 0;
    }
  }

  .desc {
    min-width: 0;

    h4 {
      margin: 0;
      font-size: 13.5px;
      line-height: 1.38;
      font-weight: 600;
      color: var(--journal-ink);
      transition: color 0.16s ease;
      .mixin-ellipsis-2();
    }
  }

  .meta-row {
    margin-top: 3px;
  }

  .author {
    margin: 0;
    font-size: 12px;
    line-height: 1.35;
    color: var(--journal-muted);
    .mixin-ellipsis-1();
  }

  .time {
    display: none;
  }

  .songlist-info {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 3px;
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);

    span {
      display: inline-flex;
      align-items: center;
      gap: 3px;
    }

    :global(svg) {
      width: 11px;
      height: 11px;
    }
  }
</style>
