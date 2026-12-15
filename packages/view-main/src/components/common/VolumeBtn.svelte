<script lang="ts">
  import PopupBtn from '@/components/material/PopupBtn.svelte'
  import { t } from '@/plugins/i18n'
  import Switch from '../base/Switch.svelte'
  import SliderBar from '../base/SliderBar.svelte'
  import type { WheelEventHandler } from 'svelte/elements'
  import { actions } from '@/shared/actions'
  import { volume, volumeMute } from '@/modules/player/reactive.svelte'

  let label = $derived($volumeMute ? $t('player__volume_muted') : `${$t('player__volume')}${Math.trunc($volume * 100)}%`)

  const handleWheel: WheelEventHandler<HTMLButtonElement> = (event) => {
    event.preventDefault()
    actions.exec('player.setVolume', Math.round($volume * 100 + (-event.deltaY / 100) * 2) / 100)
  }

  const handleUpdateVolume = (val: number) => {
    actions.exec('player.setVolume', Math.round(val * 100) / 100)
  }

  const handleUpdateVolumeMute = (val: boolean) => {
    actions.exec('player.setVolumeMute', val)
  }

  const icon = $derived(
    $volumeMute
      ? '#icon-volume-mute'
      : $volume == 0
        ? '#icon-volume-off'
        : $volume < 0.3
          ? '#icon-volume-low'
          : $volume < 0.7
            ? '#icon-volume-medium'
            : '#icon-volume-high'
  )
</script>

<PopupBtn onwheel={handleWheel} aria-label={label}>
  <div class="icon" class:muted={$volumeMute}>
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24">
      <use xlink:href={icon} />
    </svg>
  </div>
  {#snippet content()}
    <div class="setting">
      <div class="info">
        <span class="pct">{Math.trunc($volume * 100)}%</span>
        <Switch
          id="player__volume_mute"
          checked={$volumeMute}
          label={$t('player__volume_mute_label')}
          onchange={handleUpdateVolumeMute}
        />
      </div>
      <SliderBar
        aria-label={label}
        step={0.01}
        deltaStep={0.02}
        value={$volume}
        min={0}
        max={1}
        onchange={handleUpdateVolume}
      />
    </div>
  {/snippet}
</PopupBtn>

<style lang="less">
  .icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    color: var(--journal-muted);
    border-radius: var(--journal-radius-sm);
    transition:
      color 0.16s ease,
      background-color 0.16s ease;

    &:hover {
      color: var(--journal-ink);
      background: var(--journal-wash-soft);
    }

    &.muted {
      color: var(--journal-accent);
    }
  }

  .setting {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
    width: 176px;
    padding: 2px 4px;

    :global(.slider) {
      width: 100%;
    }
  }

  .info {
    display: flex;
    flex-flow: row nowrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    font-size: 13px;

    .pct {
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: var(--journal-ink);
    }
  }
</style>
