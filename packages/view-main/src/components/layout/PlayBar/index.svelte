<script>
  import CenterBar from './CenterBar.svelte'

  let width = $state(window.innerWidth)
</script>

<svelte:window bind:innerWidth={width} />
<CenterBar compact={width <= 650} />
