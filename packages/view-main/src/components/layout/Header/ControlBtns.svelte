<script lang="ts">
  import ControlBtnsDesktop from './ControlBtnsDesktop.svelte'
</script>

{#if import.meta.env.VITE_IS_DESKTOP}
  <ControlBtnsDesktop />
{/if}
