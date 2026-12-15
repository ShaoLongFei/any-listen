<script lang="ts">
  import { link } from '@/plugins/routes'
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { buildSonglistDetailUrl } from '../../Songlist/shared.svelte'

  let { item, sId }: { item: AnyListen.Resource.SongListItem; sId: string } = $props()
  let url = $derived.by(() => buildSonglistDetailUrl({ id: item.id, sid: sId }))
</script>

<li>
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
</li>

<style lang="less">
  li {
    min-width: 0;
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
