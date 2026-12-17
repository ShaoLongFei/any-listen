<script lang="ts">
  import PopupBtn from '@/components/material/PopupBtn.svelte'
  import { useNextTogglePlay } from '@/shared/compositions/useNextTogglePlay.svelte'
  import { t } from '@/plugins/i18n'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'

  const togglePlayMethod = useSettingValue('player.togglePlayMethod')
  let popup: PopupBtn

  const nextTogglePlay = useNextTogglePlay()

  const modes: ReadonlyArray<{
    id: AnyListen.AppSetting['player.togglePlayMethod']
    icon: string
    viewBox: string
    labelKey: Parameters<typeof $t>[0]
  }> = [
    { id: 'listLoop', icon: '#icon-list-loop', viewBox: '0 0 24 24', labelKey: 'player__play_toggle_mode_list_loop' },
    { id: 'random', icon: '#icon-list-random', viewBox: '0 0 24 24', labelKey: 'player__play_toggle_mode_random' },
    { id: 'list', icon: '#icon-list-order', viewBox: '0 0 24 24', labelKey: 'player__play_toggle_mode_list' },
    { id: 'singleLoop', icon: '#icon-list-single-loop', viewBox: '0 0 24 24', labelKey: 'player__play_toggle_mode_single_loop' },
    { id: 'none', icon: '#icon-unavailable', viewBox: '0 0 24 24', labelKey: 'player__play_toggle_mode_none' },
  ]

  const currentMode = $derived(modes.find((m) => m.id === togglePlayMethod.val) ?? modes[0])

  const toggleMode = (mode: AnyListen.AppSetting['player.togglePlayMethod']) => {
    popup.hide()
    nextTogglePlay.toggleMode(mode)
  }
</script>

<PopupBtn bind:this={popup} aria-label={nextTogglePlay.name}>
  <div class="trigger-icon">
    <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox={currentMode.viewBox}>
      <use xlink:href={currentMode.icon} />
    </svg>
  </div>
  {#snippet content()}
    <div class="mode-list" role="radiogroup" aria-label={nextTogglePlay.name}>
      {#each modes as mode (mode.id)}
        {@const active = togglePlayMethod.val === mode.id}
        <button
          type="button"
          role="radio"
          aria-checked={active}
          class="mode-item"
          class:active
          aria-label={$t(mode.labelKey)}
          onclick={() => {
            toggleMode(mode.id)
          }}
        >
          <svg version="1.1" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox={mode.viewBox}>
            <use xlink:href={mode.icon} />
          </svg>
          <span class="mode-label">{$t(mode.labelKey)}</span>
          {#if active}
            <span class="check" aria-hidden="true">✓</span>
          {/if}
        </button>
      {/each}
    </div>
  {/snippet}
</PopupBtn>

<style lang="less">
  .trigger-icon {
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
  }

  .mode-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 148px;
    margin: -4px;
  }

  .mode-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 32px;
    padding: 5px 10px;
    font-size: 13px;
    color: var(--journal-ink);
    text-align: left;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      background-color 0.14s ease,
      color 0.14s ease;

    &:hover,
    &:focus-visible {
      background: var(--journal-wash-soft);
      outline: none;
    }

    &.active {
      color: var(--journal-accent);
      font-weight: 600;
      background: var(--journal-wash);
      border-color: color-mix(in srgb, var(--journal-accent) 26%, var(--journal-line));
    }

    .mode-label {
      flex: 1;
      white-space: nowrap;
    }

    .check {
      flex: none;
      font-size: 12px;
      font-weight: 700;
    }
  }

  @media (forced-colors: active) {
    .mode-item.active {
      background: Highlight;
      color: HighlightText;
    }
  }
</style>
