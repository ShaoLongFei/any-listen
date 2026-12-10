<script lang="ts">
  import NextPreparation from '@/components/common/NextPreparation.svelte'
  import Cover from './Cover.svelte'
  import Info from './Info.svelte'
  // let { introend }: { introend: boolean } = $props()
</script>

<div class="left-info">
  <Cover />
  <Info />
  <NextPreparation />
</div>

<style lang="less">
  .left-info {
    display: flex;
    flex: none;
    flex-flow: column nowrap;
    align-items: center;
    width: auto;
    min-width: 0;
    max-width: 100%;
    padding: 14px 15px 14px 20px;
    contain: strict;
    // transition: flex-basis @transition-normal;

    --content-width: min(72%, 460px);
  }

  @media (max-width: 720px) {
    .left-info {
      width: 100%;
      padding: 8px 0;
      contain: layout style;
      --content-width: min(72%, 32vh);
    }
  }
</style>
