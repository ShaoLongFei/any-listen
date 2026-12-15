<script lang="ts">
  import type { File } from './shared'
  import SvgIcon from '@/components/base/SvgIcon.svelte'

  let {
    file,
    picstyle,
    disabled = false,
    selected = false,
    selectfolder = false,
    selectedactive,
    onclick,
    ongoto,
  }: {
    file: File
    picstyle: string
    selected?: boolean
    disabled?: boolean
    selectfolder?: boolean
    selectedactive?: boolean
    onclick: () => void
    ongoto?: () => void
  } = $props()

  const handleSelect = () => {
    if (disabled) return
    onclick()
  }
</script>

<div
  class="container"
  role="button"
  tabindex="0"
  class:disabled
  class:selected
  class:selectedactive
  onkeydown={(event) => {
    if (event.repeat || disabled) return
    switch (event.key) {
      case 'Enter':
      case ' ':
        event.preventDefault()
        event.stopPropagation()
        if (selectfolder) {
          if (event.key === ' ') {
            handleSelect()
          } else {
            ongoto?.()
          }
        } else if (file.isFile) {
          handleSelect()
        } else {
          ongoto?.()
        }
        break
    }
  }}
  onclick={() => {
    handleSelect()
  }}
>
  <div class="pic" style={picstyle}>
    {#if file.isFile}
      {#if file.musicFile}
        <SvgIcon name="audio_file" />
      {:else}
        <SvgIcon name="file" />
      {/if}
    {:else}
      <SvgIcon name="folder" />
    {/if}
  </div>
  <div class="name" title={file.name}>
    {file.name}
  </div>
</div>

<style lang="less">
  .container {
    position: relative;
    display: flex;
    flex-flow: row nowrap;
    gap: 10px;
    align-items: center;
    height: 100%;
    padding: 0 12px;
    font-size: 13px;
    color: var(--journal-ink);
    cursor: pointer;
    background-color: transparent;
    border-bottom: 1px solid var(--journal-line);
    transition: background-color 0.14s ease, color 0.14s ease;

    &:not(.selected):not(.disabled):hover {
      background-color: var(--journal-wash-soft);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -2px;
    }

    &.selected {
      color: var(--journal-accent);
      font-weight: 500;
      background-color: var(--journal-accent-soft);
    }

    &.disabled {
      cursor: not-allowed;
      opacity: 0.45;
    }

    &.selectedactive {
      outline: 1px dashed var(--journal-accent);
      outline-offset: -1px;
    }
  }

  .pic {
    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    color: var(--journal-accent);

    :global(svg) {
      width: 100%;
      height: 100%;
    }
  }

  .name {
    flex: 1 1 auto;
    min-width: 0;
    .mixin-ellipsis-1();
  }
</style>
