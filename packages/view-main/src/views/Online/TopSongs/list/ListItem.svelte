<script lang="ts">
  import { link } from '@/plugins/routes'
  import Image from '@/components/base/Image.svelte'
  import { buildTopSongsDetailUrl } from '../../TopSongs/shared.svelte'

  let { item, sId }: { item: AnyListen.Resource.TopSongsItem; sId: string } = $props()
  let url = $derived(buildTopSongsDetailUrl({ id: item.id, sid: sId }))
</script>

<li aria-label={item.name}>
  <a class="list-item" href={url.url} {@attach link()}>
    <div class="image">
      <Image src={item.pic} alt={item.name} />
    </div>
    <div class="desc">
      <h4 title={item.name}>{item.name}</h4>
    </div>
  </a>
</li>

<style lang="less">
  li {
    min-width: 0;
  }

  .list-item {
    display: flex;
    flex-flow: column nowrap;
    gap: 7px;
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

    .image {
      width: 100%;
      aspect-ratio: 1 / 1;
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
        font-size: 13px;
        font-weight: 600;
        line-height: 1.35;
        color: var(--journal-ink);
        transition: color 0.16s ease;
        .mixin-ellipsis-2();
      }
    }
  }
</style>
