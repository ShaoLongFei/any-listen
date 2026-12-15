<script lang="ts">
  import NextPreparation from '@/components/common/NextPreparation.svelte'
  import Cover from './Cover.svelte'
  import Info from './Info.svelte'
</script>

<div class="left-info">
  <div class="sleeve-block">
    <Cover />
    <Info />
    <div class="prep-wrap">
      <NextPreparation />
    </div>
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
    --content-width: min(100%, 340px);
  }

  .sleeve-block {
    display: flex;
    flex-flow: column nowrap;
    align-items: flex-start;
    width: var(--content-width);
    max-width: 100%;
    gap: 14px;
  }

  .prep-wrap {
    width: 100%;
    min-width: 0;
  }

  @media (max-width: 720px) {
    .left-info {
      justify-content: flex-start;
      --content-width: 100%;
    }

    .sleeve-block {
      flex-flow: row nowrap;
      align-items: center;
      gap: 14px;
    }

    .prep-wrap {
      display: none;
    }
  }
</style>
