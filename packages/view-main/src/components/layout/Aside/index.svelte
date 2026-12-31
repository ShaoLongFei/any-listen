<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { link, location, query } from '@/plugins/routes'
  import type { Position } from '@/components/base/Menu.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import Logo from './Logo.svelte'
  import Nav from './Nav.svelte'
  import MyList from './MyList/index.svelte'
  import MyListMenu from './MyList/Menu.svelte'
  import type { ComponentExports } from 'svelte'

  let expanded = $state(false)
  let menuBtn = $state<HTMLButtonElement | null>(null)
  let listMenu = $state<ComponentExports<typeof MyListMenu> | null>(null)
  let activeMenuListId = $state<string | null>(null)

  $effect(() => {
    void $location
    void $query
    expanded = false
  })

  const closeDrawer = (restoreFocus = false) => {
    if (!expanded) return
    expanded = false
    if (restoreFocus && menuBtn?.isConnected) {
      menuBtn.focus()
    }
  }

  const handleOpenListMenu = (item: Koda.List.MyListInfo | null, position: Position) => {
    activeMenuListId = item?.id ?? null
    void listMenu?.show(item, position)
  }

  const handleWindowKeydown = (event: KeyboardEvent) => {
    if (expanded && event.key === 'Escape') {
      event.preventDefault()
      closeDrawer(true)
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<aside class="aside" class:drawer-open={expanded}>
  {#if import.meta.env.VITE_IS_MAC}
    <div class="drag-no-any-modal mac-spacer"></div>
  {/if}
  <div class="brand"><Logo /></div>
  <button
    bind:this={menuBtn}
    type="button"
    class="mobile-menu"
    aria-label={$t('journal.nav.discover')}
    aria-controls="navigation-panel"
    aria-expanded={expanded}
    onclick={() => {
      expanded = !expanded
    }}
  >
    {expanded ? '×' : '☰'}
  </button>

  {#if expanded}
    <button
      type="button"
      class="drawer-backdrop"
      aria-label={$t('btn_close')}
      tabindex="-1"
      onclick={() => closeDrawer(true)}
    ></button>
  {/if}

  <div id="navigation-panel" class="panel" class:expanded>
    <div class="drawer-brand"><Logo /></div>
    <Nav {activeMenuListId} onopenmenu={handleOpenListMenu} />
    <MyList {activeMenuListId} onopenmenu={handleOpenListMenu} />
    <div class="manage-footer">
      <section class="manage-section" aria-label={$t('journal.nav.manage')}>
        <h2>{$t('journal.nav.manage')}</h2>
        <a
          href="/settings"
          {@attach link()}
          class="nav-link"
          class:active={$location === '/settings'}
          aria-current={$location === '/settings' ? 'page' : undefined}
        >
          <SvgIcon name="settings" />
          <span class="label">{$t('setting')}</span>
        </a>
      </section>
    </div>
  </div>
</aside>

<MyListMenu
  bind:this={listMenu}
  onhide={() => {
    activeMenuListId = null
  }}
/>

<style lang="less">
  .aside {
    position: relative;
    width: clamp(192px, 18.6vw, 224px);
    display: flex;
    flex-direction: column;
    flex: none;
    min-height: 0;
    background: var(--journal-side-glass);
    backdrop-filter: blur(var(--journal-glass-blur));
    color: var(--journal-ink);
    border-right: 1px solid var(--journal-line);
  }

  .mac-spacer {
    flex: none;
    padding-top: calc(env(titlebar-area-height, 30px) + 4px);
  }

  .brand {
    flex: none;
  }

  .drawer-brand {
    display: none;
  }

  .panel {
    display: flex;
    flex: 1;
    min-height: 0;
    flex-direction: column;
  }

  .mobile-menu,
  .drawer-backdrop {
    display: none;
  }

  .manage-footer {
    flex: none;
    padding: 8px 12px 10px;
    border-top: 1px solid var(--journal-line);
    background: var(--journal-side-glass);
  }

  .manage-section {
    h2 {
      padding: 0 10px;
      margin-bottom: 4px;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.08em;
      color: var(--journal-muted);
    }
  }

  .nav-link {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 34px;
    padding: 4px 10px;
    color: var(--journal-ink);
    text-decoration: none;
    border-radius: var(--journal-radius-sm);
    font-size: 13.5px;
    transition:
      background-color 0.16s ease,
      color 0.16s ease;

    &:hover {
      background: var(--journal-wash-soft);
      color: var(--journal-ink);
    }

    &.active {
      font-weight: 650;
      color: var(--journal-accent);
      background: var(--journal-wash);
      box-shadow: var(--journal-surface-highlight), inset 0 0 0 1px color-mix(in srgb, var(--journal-accent) 24%, transparent);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -2px;
    }

    :global(svg) {
      flex: none;
      width: 17px;
      height: 17px;
      color: inherit;
    }

    .label {
      flex: 1;
      min-width: 0;
      .mixin-ellipsis-1();
    }
  }

  @media (max-width: 768px) {
    .aside {
      position: absolute;
      inset: 0;
      z-index: 20;
      width: auto;
      border-right: 0;
      background: none;
      pointer-events: none;
    }

    .brand {
      display: none;
    }

    .mobile-menu {
      position: absolute;
      top: calc(7px + env(safe-area-inset-top, 0px));
      left: 6px;
      z-index: 24;
      display: inline-grid;
      place-items: center;
      pointer-events: auto;
      width: 40px;
      height: 40px;
      border: 1px solid transparent;
      border-radius: var(--journal-radius-sm);
      color: var(--journal-ink);
      background: transparent;
      font-size: 20px;
      line-height: 1;
      cursor: pointer;

      &:hover {
        color: var(--journal-accent);
        background: var(--journal-wash-soft);
      }

      &:focus-visible {
        outline: 2px solid var(--journal-focus);
        outline-offset: 2px;
      }
    }

    .drawer-backdrop {
      position: absolute;
      inset: 0;
      z-index: 21;
      display: block;
      pointer-events: auto;
      border: none;
      background: var(--journal-overlay-scrim);
      cursor: default;
    }

    .panel {
      display: none;
    }

    .panel.expanded {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      z-index: 22;
      display: flex;
      pointer-events: auto;
      width: min(284px, 84vw);
      padding-top: max(4px, env(safe-area-inset-top, 0px));
      padding-bottom: env(safe-area-inset-bottom, 0px);
      background: var(--journal-side);
      border-right: 1px solid var(--journal-line);
      box-shadow: var(--journal-shadow-lg);
      overflow: hidden;
      animation: drawer-slide-in 0.16s ease-out;
    }

    .panel.expanded :global(.nav-row),
    .panel.expanded .nav-link {
      min-height: 40px;
    }

    .drawer-brand {
      display: block;
      padding-left: 38px;
      border-bottom: 1px solid var(--journal-line);
      margin-bottom: 6px;
    }
  }

  @keyframes drawer-slide-in {
    from {
      transform: translateX(-16px);
      opacity: 0.6;
    }
    to {
      transform: translateX(0);
      opacity: 1;
    }
  }

  @media (forced-colors: active) {
    .nav-link.active {
      background: Highlight;
      color: HighlightText;
    }
  }
</style>
