<script lang="ts">
  import Btn from '@/components/base/Btn.svelte'
  import Checkbox from '@/components/base/Checkbox.svelte'
  import Modal from '@/components/material/Modal.svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { updateSetting } from '@/modules/setting/store/action'
  import { t } from '@/plugins/i18n'
  import { freqs } from '@/plugins/player'
  import AudioConvolution from './AudioConvolution.svelte'
  import BiquadFilter from './BiquadFilter.svelte'
  import JamesDspEnhance from './JamesDspEnhance.svelte'
  import PitchShifter from './PitchShifter.svelte'

  let { teleport }: { teleport?: 'string' } = $props()
  let visible = $state(false)

  const masterEnabled = useSettingValue('player.soundEffect.jamesdsp.enable')

  const handleToggleMaster = (checked: boolean) => {
    void updateSetting({
      'player.soundEffect.jamesdsp.enable': checked,
    })
  }

  const handleResetAll = () => {
    const patch: Partial<AnyListen.AppSetting> = {
      'player.soundEffect.jamesdsp.enable': false,
      'player.soundEffect.jamesdsp.bassGainDb': 0,
      'player.soundEffect.jamesdsp.stereoLevel': 0,
      'player.soundEffect.jamesdsp.crossfeedMode': -1,
      'player.soundEffect.jamesdsp.reverbPreset': -1,
      'player.soundEffect.jamesdsp.tubeDriveDb': 0,
      'player.soundEffect.jamesdsp.postGainDb': 0,
      'player.soundEffect.convolution.fileName': '',
      'player.soundEffect.convolution.mainGain': 10,
      'player.soundEffect.convolution.sendGain': 0,
      'player.soundEffect.pitchShifter.playbackRate': 1,
    }
    for (const hz of freqs) {
      patch[`player.soundEffect.biquadFilter.hz${hz}`] = 0
    }
    void updateSetting(patch)
  }
</script>

<button
  type="button"
  class="btn"
  class:active={masterEnabled.val}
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
  <div class="wrapper">
    <div class="topbar">
      <div class="title-group">
        <h2 class="title">{$t('player__sound_effect')}</h2>
        <span class="badge">{$t('player__sound_effect_jamesdsp_badge')}</span>
      </div>
      <div class="actions">
        <Checkbox
          id="player__sound_effect_jamesdsp_master"
          label={$t('player__sound_effect_jamesdsp_master')}
          checked={masterEnabled.val}
          onchange={handleToggleMaster}
        />
        <Btn min onclick={handleResetAll}>{$t('player__sound_effect_jamesdsp_reset_all')}</Btn>
      </div>
    </div>
    <div class="content" class:bypassed={!masterEnabled.val}>
      <div class="scroll row">
        <JamesDspEnhance />
        <PitchShifter />
      </div>
      <div class="scroll row">
        <BiquadFilter />
        <div class="conv-divider">
          <AudioConvolution />
        </div>
      </div>
    </div>
  </div>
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

    &.active {
      color: var(--color-primary);
    }

    &:hover {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 1px;
    }
  }

  .wrapper {
    display: flex;
    flex-flow: column nowrap;
    min-height: 0;
    max-height: 82vh;
  }

  .topbar {
    display: flex;
    flex: none;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 16px 10px;
    border-bottom: 1px dashed var(--color-primary-light-100-alpha-700);
  }

  .title-group {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .title {
    font-size: 15px;
    font-weight: 600;
    color: var(--color-font);
  }

  .badge {
    padding: 2px 7px;
    font-size: 11px;
    font-weight: 500;
    color: var(--color-primary);
    background: var(--color-primary-light-400-alpha-700);
    border: 1px solid var(--color-primary-light-200-alpha-700);
    border-radius: 999px;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 12px;

    :global(.checkbox) {
      font-size: 13px;
    }
  }

  .content {
    position: relative;
    display: flex;
    flex: auto;
    flex-flow: row nowrap;
    gap: 10px;
    min-height: 0;
    padding: 0 5px;
    margin: 12px 0;
    transition: opacity @transition-normal;

    &.bypassed {
      opacity: 0.72;
    }

    &::before {
      .mixin-after();

      position: absolute;
      left: 50%;
      height: 100%;
      border-left: 1px dashed var(--color-primary-light-100-alpha-700);
    }

    :global {
      .player-sound-effect-title {
        padding-bottom: 6px;
        font-size: 14px;
      }
    }
  }

  .row {
    display: flex;
    flex-flow: column nowrap;
    gap: 14px;
    width: 50%;
    padding: 0 12px;
  }

  .conv-divider {
    position: relative;
    padding-top: 14px;
    &::before {
      .mixin-after();
      position: absolute;
      top: 0;
      width: 100%;
      height: 1px;
      border-top: 1px dashed var(--color-primary-light-100-alpha-700);
    }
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
</style>
