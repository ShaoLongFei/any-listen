<script lang="ts">
  import CoverDetailToggle from '@/components/common/CoverDetailToggle.svelte'
  import { setShowPlayDetail } from '@/modules/playDetail/store/action'
  import { t } from '@/plugins/i18n'
  import RightControlBtns from './RightControlBtns.svelte'
  import LeftControlBtns from './LeftControlBtns.svelte'
  import MiddlePlayProgress from './MiddlePlayProgress.svelte'
  import PlayBtns from './PlayBtns.svelte'
  import { fade } from 'svelte/transition'

  let { introend }: { introend: boolean } = $props()
</script>

<footer class="footer">
  {#if introend}
    <div in:fade={{ delay: 5 }} class="footer-content">
      <MiddlePlayProgress />
      <div class="control">
        <div class="side left">
          <CoverDetailToggle
            direction="down"
            ariaLabel={$t('play_detail.hide_tip')}
            onclick={() => {
              setShowPlayDetail(false)
            }}
          />
          <LeftControlBtns />
        </div>
        <PlayBtns />
        <div class="side right">
          <RightControlBtns />
        </div>
      </div>
    </div>
  {/if}
</footer>

<style lang="less">
  .footer {
    position: relative;
    z-index: 4;
    flex: none;
    border-top: 1px solid var(--journal-line);
    background-color: var(--journal-side);
  }

  .footer-content {
    position: relative;
    box-sizing: border-box;
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
    width: 100%;
    padding: 8px clamp(12px, 2.2vw, 28px) 17.5px;
  }

  .control {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    min-height: 48px;
    gap: 12px;
  }

  .side {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    min-width: 0;

    &.left {
      justify-content: flex-start;
      gap: 14px;
    }

    &.right {
      justify-content: flex-end;
    }
  }
</style>
