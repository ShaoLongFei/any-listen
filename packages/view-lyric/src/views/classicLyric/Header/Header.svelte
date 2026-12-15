<script lang="ts">
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import ControlBtns from './ControlBtns.svelte'
  import { fade } from 'svelte/transition'
  const lock = useSettingValue('desktopLyric.isLock')
</script>

{#if !lock.val}
  <header class="header" transition:fade>
    <ControlBtns />
  </header>
{/if}

<style lang="less" module>
  .header {
    position: absolute;
    top: 4px;
    right: 4px;
    z-index: 2;
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    justify-content: flex-end;
    background-color: rgba(50, 45, 41, 0.88);
    border: 1px solid rgba(255, 251, 244, 0.18);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-md);
  }
</style>
