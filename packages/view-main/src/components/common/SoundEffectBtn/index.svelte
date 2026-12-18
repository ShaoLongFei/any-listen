<script lang="ts">
  import Modal from '@/components/material/Modal.svelte'
  import { t } from '@/plugins/i18n'
  import AudioConvolution from './AudioConvolution.svelte'
  import BiquadFilter from './BiquadFilter.svelte'
  import PitchShifter from './PitchShifter.svelte'
  import AudioPanner from './AudioPanner.svelte'
  let { teleport }: { teleport?: 'string' } = $props()
  let visible = $state(false)
</script>

<button
  type="button"
  class="btn"
  aria-label={$t('player__sound_effect')}
  title={$t('player__sound_effect')}
  onclick={() => {
    visible = true
  }}
>
  <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24">
    <use xlink:href="#icon-tune" />
  </svg>
</button>
<Modal bind:visible bgclose {teleport}>
  <!-- <main class="main"> -->
  <!-- <h2 class="title">{{ $t('theme_edit_modal__title') }}</h2> -->
  <div class="content">
    <div class="scroll row">
      <AudioConvolution />
      <PitchShifter />
      <AudioPanner />
    </div>
    <div class="scroll row">
      <BiquadFilter />
    </div>
  </div>
  <!-- </main> -->
</Modal>

<style lang="less">
  .btn {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    color: var(--journal-muted);
    cursor: pointer;
    background-color: transparent;
    border: none;
    border-radius: var(--journal-radius-sm);
    transition:
      color 0.16s ease,
      background-color 0.16s ease;

    &:hover {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }

  // .main {
  //   min-width: 300px;
  //   // max-height: 100%;
  //   // overflow: hidden;
  //   display: flex;
  //   flex-flow: column nowrap;
  //   justify-content: center;
  //   min-height: 0;
  // }
  // .title {
  //   flex: none;
  //   font-size: 16px;
  //   color: var(--color-font);
  //   line-height: 1.3;
  //   text-align: center;
  //   padding: 10px;
  // }
  .content {
    position: relative;
    display: flex;
    flex-flow: row nowrap;
    gap: 10px;
    min-height: 0;
    padding: 0 5px;
    margin: 15px 0;

    &::before {
      .mixin-after();

      position: absolute;
      left: 50%;
      height: 100%;
      border-left: 1px dashed var(--color-primary-light-100-alpha-700);
    }
    // width: 400px;

    :global {
      // .player__sound_effect_contnet {
      //   display: flex;
      // }
      .player-sound-effect-title {
        padding-bottom: 8px;
        // margin-bottom: 10px;
        font-size: 14px;
      }
    }
  }

  .row {
    display: flex;
    flex-flow: column nowrap;
    gap: 15px;
    width: 50%;
    padding: 0 10px;
  }

  @media (max-width: 720px) {
    .content {
      flex-flow: column nowrap;
      gap: 18px;
      margin: 0;
      padding: 12px 14px 16px;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;

      &::before {
        display: none;
      }
    }

    .row {
      flex: none;
      width: 100%;
      padding: 0;
      overflow: visible;
    }
  }

  // .tip {
  //   padding: 0 15px 15px;
  //   margin-top: 5px;
  //   font-size: 12px;
  //   line-height: 1.25;
  //   color: var(--color-font);
  // }
</style>
