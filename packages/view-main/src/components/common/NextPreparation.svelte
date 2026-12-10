<script lang="ts">
  import { nextPreparation } from '@/modules/player/preparation'
  import { t } from '@/plugins/i18n'
  import PreparationBadge from './PreparationBadge.svelte'
  let { compact = false }: { compact?: boolean } = $props()
</script>

{#if $nextPreparation.track}
  <div class="summary" title={$nextPreparation.track.name}>
    <span class="next">{$t('player__next')}</span>
    <PreparationBadge status={$nextPreparation.status} label={$t(`player__preparation_${$nextPreparation.status}`)} {compact} />
    <span class="track">{$nextPreparation.track.name}</span>
  </div>
{/if}

<style>
  .summary { display: flex; align-items: center; gap: 0.35rem; min-width: 0; max-width: 100%; color: var(--color-font-label); font-size: 0.75rem; }
  .next { flex: none; }
  .track { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
</style>
