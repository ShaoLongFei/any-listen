<script lang="ts">
  import Image from '@/components/base/Image.svelte'
  import { musicInfo } from '@/modules/player/reactive.svelte'

  let pic = $derived($musicInfo.pic)
  let trackKey = $derived(`${$musicInfo.id ?? ''}:${pic ?? ''}`)
</script>

<div class="cover">
  {#key trackKey}
    <Image src={pic} />
  {/key}
</div>

<style lang="less">
  .cover {
    position: relative;
    flex: none;
    width: 100%;
    max-width: 340px;
    aspect-ratio: 1 / 1;
    overflow: hidden;
    contain: strict;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-md);

    :global(.pic) {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
  }

  @media (max-width: 720px) {
    .cover {
      width: 84px;
      height: 84px;
      max-width: 84px;
      box-shadow: var(--journal-shadow-sm);
    }
  }
</style>
