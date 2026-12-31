<script lang="ts">
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import SettingItem from './SettingItem.svelte'
  import type { SettingListComponentItem, SettingListItem, SettingListSection } from './settings'
  import { type Message, t } from '@/plugins/i18n'
  import SvgIcon from '@/components/base/SvgIcon.svelte'

  let {
    settings,
    onback,
  }: {
    settings: SettingListSection
    onback?: () => void
  } = $props()

  type RenderBlock =
    | { kind: 'card'; key: string; items: Exclude<SettingListItem, { type: 'hr' }>[] }
    | { kind: 'standalone'; key: string; item: SettingListComponentItem }

  interface RenderGroup {
    key: string
    title?: keyof Message
    blocks: RenderBlock[]
  }

  let scrollEl: HTMLElement | null = $state(null)

  const groups = $derived.by((): RenderGroup[] => {
    const rawItems = settings.list.filter((item): item is SettingListItem => item !== null)
    const result: RenderGroup[] = []
    let currentGroup: RenderGroup = { key: `${settings.id}-root`, blocks: [] }

    const flushCard = (cardItems: Exclude<SettingListItem, { type: 'hr' }>[]) => {
      if (!cardItems.length) return
      const first = cardItems[0]
      const key = `${currentGroup.key}-card-${first.id || first.name || currentGroup.blocks.length}`
      currentGroup.blocks.push({ kind: 'card', key, items: [...cardItems] })
      cardItems.length = 0
    }

    let pendingCard: Exclude<SettingListItem, { type: 'hr' }>[] = []

    for (const item of rawItems) {
      if (item.type === 'hr') {
        flushCard(pendingCard)
        if (currentGroup.blocks.length > 0 || currentGroup.title) {
          result.push(currentGroup)
        }
        currentGroup = {
          key: `${settings.id}-${item.id || item.name}`,
          title: item.name,
          blocks: [],
        }
        continue
      }
      if (item.type === 'component' && item.standalone) {
        flushCard(pendingCard)
        currentGroup.blocks.push({
          kind: 'standalone',
          key: `${currentGroup.key}-solo-${item.id || item.name || currentGroup.blocks.length}`,
          item,
        })
      } else {
        pendingCard.push(item)
      }
    }

    flushCard(pendingCard)
    if (currentGroup.blocks.length > 0 || currentGroup.title) {
      result.push(currentGroup)
    }
    return result
  })

  $effect(() => {
    // Scroll back to top when switching chapters
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    settings.id
    if (scrollEl) scrollEl.scrollTop = 0
  })
</script>

<div class="settings-list-container">
  <div class="settings-list-scroll" bind:this={scrollEl} {@attach verticalScrollbar({ offset: '4px' })}>
    <div class="settings-list-inner">
      {#if onback}
        <button type="button" class="chapter-back-btn" onclick={onback}>
          <SvgIcon name="back" />
          <span>{$t('settings.back_to_chapters')}</span>
        </button>
      {/if}

      <header class="chapter-header">
        <div class="chapter-title-row">
          <span class="chapter-icon" aria-hidden="true">
            <SvgIcon name={settings.icon} />
          </span>
          <h2 class="settings-title">{$t(settings.name)}</h2>
        </div>
        {#if settings.description}
          <p class="chapter-desc">{$t(settings.description)}</p>
        {/if}
      </header>

      <div class="settings-sections">
        {#each groups as group (group.key)}
          <section class="settings-section">
            {#if group.title}
              <h3 class="section-eyebrow">{$t(group.title)}</h3>
            {/if}
            {#each group.blocks as block (block.key)}
              {#if block.kind === 'card'}
                <div class="settings-group-card">
                  {#each block.items as item (item.id || item.name)}
                    <div class="settings-card-row">
                      <SettingItem {item} />
                    </div>
                  {/each}
                </div>
              {:else}
                <div class="settings-standalone-block">
                  <SettingItem item={block.item} />
                </div>
              {/if}
            {/each}
          </section>
        {/each}
      </div>
    </div>
  </div>
</div>

<style lang="less">
  .settings-list-container {
    display: flex;
    flex: 1 1 auto;
    flex-flow: column nowrap;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .settings-list-scroll {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
  }

  .settings-list-inner {
    max-width: 820px;
    padding: 20px clamp(16px, 2.8vw, 34px) 64px;
  }

  .chapter-header {
    display: flex;
    flex-flow: column nowrap;
    gap: 5px;
    padding-bottom: 14px;
    margin-bottom: 18px;
    border-bottom: 1px solid var(--journal-line);
  }

  .chapter-title-row {
    display: flex;
    align-items: center;
    gap: 9px;
  }

  .chapter-icon {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    color: var(--journal-accent);
    background-color: var(--journal-accent-soft);
    border-radius: var(--journal-radius-sm);

    :global(svg) {
      width: 15px;
      height: 15px;
    }
  }

  .chapter-desc {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: var(--journal-muted);
  }

  .settings-sections {
    display: flex;
    flex-flow: column nowrap;
    gap: 22px;
  }

  .settings-section {
    display: flex;
    flex-flow: column nowrap;
    gap: 12px;
  }

  .section-eyebrow {
    margin: 0;
    padding: 0 2px;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: var(--journal-muted);
  }

  .settings-group-card {
    display: flex;
    flex-flow: column nowrap;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-sm);
    overflow: hidden;
  }

  .settings-card-row {
    padding: 14px 18px;
    border-bottom: 1px solid color-mix(in srgb, var(--journal-line) 75%, transparent);

    &:last-child {
      border-bottom: none;
    }
  }

  .settings-standalone-block {
    min-width: 0;
  }

  .chapter-back-btn {
    display: none;
    align-items: center;
    gap: 6px;
    margin-bottom: 12px;
    padding: 5px 10px 5px 6px;
    font-size: 13px;
    font-weight: 500;
    color: var(--journal-accent);
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: 999px;
    cursor: pointer;

    :global(svg) {
      width: 14px;
      height: 14px;
    }

    &:hover {
      background-color: var(--journal-wash-soft);
      border-color: var(--journal-line-strong);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  @media (max-width: 700px) {
    .chapter-back-btn {
      display: inline-flex;
    }
    .settings-list-inner {
      padding-bottom: 72px;
    }
    .settings-card-row {
      padding: 12px 14px;
    }
  }
</style>
