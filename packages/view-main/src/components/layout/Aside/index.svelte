<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { link, location, query } from '@/plugins/routes'
  import { useExtensionError, useExtensionNewVersionNum } from '@/modules/extension/reactive.svelte'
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

  const updates = useExtensionNewVersionNum()
  const extError = useExtensionError()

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

  const handleOpenListMenu = (item: AnyListen.List.MyListInfo | null, position: Position) => {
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
        <a
          href="/extenstion"
          {@attach link()}
          class="nav-link"
          class:active={$location === '/extenstion'}
          aria-current={$location === '/extenstion' ? 'page' : undefined}
        >
          <SvgIcon name="puzzle" />
          <span class="label">{$t('extenstion')}</span>
          {#if updates.val || extError.val}
            <span class="pill" class:error={extError.val}>{extError.val ? '!' : updates.val}</span>
          {/if}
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
    background: var(--journal-side);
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
    background: var(--journal-side);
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

    .pill {
      flex: none;
      min-width: 18px;
      height: 18px;
      padding: 0 5px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: var(--journal-accent);
      background: var(--journal-surface);
      border: 1px solid color-mix(in srgb, var(--journal-accent) 30%, var(--journal-line));
      border-radius: 999px;

      &.error {
        color: var(--journal-accent-ink);
        background: var(--journal-danger);
        border-color: var(--journal-danger);
      }
    }
  }

  @media (max-width: 650px) {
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
      top: 7px;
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
      background: rgba(50, 45, 41, 0.32);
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
      width: min(276px, 84vw);
      padding-top: 4px;
      background: var(--journal-side);
      border-right: 1px solid var(--journal-line);
      box-shadow: var(--journal-shadow-lg);
      overflow: hidden;
    }

    .drawer-brand {
      display: block;
      padding-left: 38px;
      border-bottom: 1px solid var(--journal-line);
      margin-bottom: 6px;
    }
  }

  @media (forced-colors: active) {
    .nav-link.active {
      background: Highlight;
      color: HighlightText;
    }
  }
</style>
