<script lang="ts">
  import SliderBar from '@/components/base/SliderBar.svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { updateSetting } from '@/modules/setting/store/action'
  import { t } from '@/plugins/i18n'
  import { JAMESDSP_CROSSFEED_MODES, JAMESDSP_REVERB_PRESETS } from '@/plugins/player'

  const bassGainDb = useSettingValue('player.soundEffect.jamesdsp.bassGainDb')
  const stereoLevel = useSettingValue('player.soundEffect.jamesdsp.stereoLevel')
  const crossfeedMode = useSettingValue('player.soundEffect.jamesdsp.crossfeedMode')
  const reverbPreset = useSettingValue('player.soundEffect.jamesdsp.reverbPreset')
  const tubeDriveDb = useSettingValue('player.soundEffect.jamesdsp.tubeDriveDb')
  const postGainDb = useSettingValue('player.soundEffect.jamesdsp.postGainDb')

  const updateWithAutoEnable = (patch: Partial<AnyListen.AppSetting>) => {
    void updateSetting({
      'player.soundEffect.jamesdsp.enable': true,
      ...patch,
    })
  }

  const formatBoostDb = (val: number) => `+${Math.max(0, val).toFixed(1)} dB`
</script>

<div class="section">
  <h3 class="player-sound-effect-title">{$t('player__sound_effect_bass_tube_section')}</h3>
  <div class="sliders">
    <div class="row">
      <span class="label">{$t('player__sound_effect_bass_boost')}</span>
      <SliderBar
        value={bassGainDb.val}
        min={0}
        max={15}
        step={0.5}
        onchange={(v) => {
          updateWithAutoEnable({ 'player.soundEffect.jamesdsp.bassGainDb': Math.round(v * 2) / 2 })
        }}
      />
      <span class="value">{bassGainDb.val.toFixed(1)} dB</span>
    </div>
    <div class="row">
      <span class="label">{$t('player__sound_effect_tube_drive')}</span>
      <SliderBar
        value={tubeDriveDb.val}
        min={0}
        max={12}
        step={0.5}
        onchange={(v) => {
          updateWithAutoEnable({ 'player.soundEffect.jamesdsp.tubeDriveDb': Math.round(v * 2) / 2 })
        }}
      />
      <span class="value">{tubeDriveDb.val.toFixed(1)} dB</span>
    </div>
    <div class="row">
      <span class="label">{$t('player__sound_effect_post_gain')}</span>
      <SliderBar
        value={Math.max(0, postGainDb.val)}
        min={0}
        max={12}
        step={0.5}
        onchange={(v) => {
          updateWithAutoEnable({ 'player.soundEffect.jamesdsp.postGainDb': Math.max(0, Math.round(v * 2) / 2) })
        }}
      />
      <span class="value">{formatBoostDb(postGainDb.val)}</span>
    </div>
  </div>
</div>

<div class="section divider">
  <h3 class="player-sound-effect-title">{$t('player__sound_effect_spatial_section')}</h3>
  <div class="sliders">
    <div class="row">
      <span class="label">{$t('player__sound_effect_stereo_wide')}</span>
      <SliderBar
        value={stereoLevel.val}
        min={0}
        max={100}
        step={1}
        onchange={(v) => {
          updateWithAutoEnable({ 'player.soundEffect.jamesdsp.stereoLevel': Math.round(v) })
        }}
      />
      <span class="value">{Math.round(stereoLevel.val)}%</span>
    </div>
  </div>
  <div class="sub-label">{$t('player__sound_effect_crossfeed')}</div>
  <div class="chips">
    {#each JAMESDSP_CROSSFEED_MODES as mode (mode.value)}
      <button
        type="button"
        class="chip"
        class:active={crossfeedMode.val === mode.value}
        onclick={() => {
          updateWithAutoEnable({ 'player.soundEffect.jamesdsp.crossfeedMode': mode.value })
        }}
      >
        {$t(mode.labelKey)}
      </button>
    {/each}
  </div>
</div>

<div class="section divider">
  <h3 class="player-sound-effect-title">{$t('player__sound_effect_reverb_section')}</h3>
  <div class="chips">
    {#each JAMESDSP_REVERB_PRESETS as preset (preset.value)}
      <button
        type="button"
        class="chip"
        class:active={reverbPreset.val === preset.value}
        onclick={() => {
          updateWithAutoEnable({ 'player.soundEffect.jamesdsp.reverbPreset': preset.value })
        }}
      >
        {$t(preset.labelKey)}
      </button>
    {/each}
  </div>
</div>

<style lang="less">
  .section {
    position: relative;
    display: flex;
    flex: none;
    flex-flow: column nowrap;
    gap: 8px;
    min-height: 0;

    &.divider {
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

    :global {
      .slider {
        flex: auto;
      }
    }
  }

  .sliders {
    display: flex;
    flex-flow: column nowrap;
    gap: 12px;
    width: 100%;
  }

  .row {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    gap: 8px;
  }

  .label {
    flex: none;
    min-width: 84px;
    font-size: 12px;
  }

  .value {
    flex: none;
    width: 56px;
    font-size: 12px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .sub-label {
    margin-top: 4px;
    font-size: 12px;
    color: var(--color-font-label);
  }

  .chips {
    display: flex;
    flex-flow: row wrap;
    gap: 6px;
  }

  .chip {
    padding: 4px 10px;
    font-size: 12px;
    line-height: 1.3;
    color: var(--color-font);
    cursor: pointer;
    background: var(--color-primary-light-400-alpha-700);
    border: 1px solid var(--color-primary-light-200-alpha-700);
    border-radius: 6px;
    transition:
      background-color @transition-fast,
      color @transition-fast,
      border-color @transition-fast;

    &:hover {
      border-color: var(--color-primary);
    }

    &.active {
      color: var(--color-btn-background);
      background: var(--color-primary);
      border-color: var(--color-primary);
    }
  }
</style>
