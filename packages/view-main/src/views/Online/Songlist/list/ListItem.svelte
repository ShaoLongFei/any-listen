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
      <h4>{item.name}</h4>
      <div>
        <p class="author">{item.author}</p>
        {#if item.time}
          <p class="time">{item.time}</p>
        {/if}
        <div class="songlist-info">
          {#if item.total != null}
            <span><SvgIcon name="music" />{item.total}</span>
          {/if}
          {#if item.play_count != null}
            <span><SvgIcon name="headphones" />{item.play_count}</span>
          {/if}
        </div>
      </div>
    </div>
  </a>
</li>

<style lang="less">
  li {min-width:0;}.list-item {display:grid;gap:8px;text-decoration:none;color:var(--color-font);}.image {aspect-ratio:1;overflow:hidden;border-radius:12px;}.desc {min-width:0;}.desc h4 {font-size:15px;line-height:1.35;font-weight:650;.mixin-ellipsis-2();}.desc p,.songlist-info {font-size:12px;color:var(--color-font-label);margin-top:4px;}.songlist-info {display:flex;gap:12px;}.time {display:none;}.list-item:hover h4 {text-decoration:underline;}
</style>