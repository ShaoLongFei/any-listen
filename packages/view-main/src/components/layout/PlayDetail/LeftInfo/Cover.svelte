<script lang="ts">
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import CoverSquare from './CoverSquare.svelte'
  import CoverCD from './CoverCD.svelte'

  const coverStyle = useSettingValue('playDetail.coverStyle')
</script>

{#if coverStyle.val === 'square'}
  <CoverSquare />
{:else}
  <CoverCD />
{/if}
