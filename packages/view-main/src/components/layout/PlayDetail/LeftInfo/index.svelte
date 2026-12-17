<script lang="ts">
  import Cover from './Cover.svelte'
  import Info from './Info.svelte'
  import FeaturedComments from './FeaturedComments.svelte'

  let {
    comments = [],
    musicInfo = null,
  }: {
    comments?: AnyListen.Resource.MusicCommentItem[]
    musicInfo?: AnyListen.Music.MusicInfo | null
  } = $props()
</script>

<div class="left-info">
  <div class="sleeve-block">
    <Cover />
    <Info />
    <FeaturedComments {comments} {musicInfo} />
  </div>
</div>

<style lang="less">
  .left-info {
    display: flex;
    flex-flow: column nowrap;
    align-items: center;
    justify-content: center;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    pointer-events: none;
    --content-width: min(100%, 340px);
  }

  .sleeve-block {
    display: flex;
    flex-flow: column nowrap;
    align-items: flex-start;
    width: var(--content-width);
    max-width: 100%;
    gap: 12px;
    pointer-events: auto;
  }

  @media (max-width: 720px) {
    .left-info {
      justify-content: flex-start;
      --content-width: 100%;
    }

    .sleeve-block {
      flex-flow: row wrap;
      align-items: center;
      gap: 10px 14px;
    }
  }
</style>
