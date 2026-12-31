<div class="aside-logo" class:drag-no-any-modal={import.meta.env.VITE_IS_DESKTOP}>
  <span class="brand-mark" aria-hidden="true">
    <svg viewBox="0 0 120 120" width="24" height="24" fill="none">
      <defs>
        <linearGradient id="koda-aside-g" x1="14" y1="22" x2="106" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#FF7882" />
          <stop offset="48%" stop-color="#E13279" />
          <stop offset="100%" stop-color="#5B34E8" />
        </linearGradient>
      </defs>
      <path d="M14 66 C29 94, 46 94, 60 60 C74 26, 91 26, 106 54" stroke="#FF7882" stroke-width="13" stroke-linecap="round" opacity="0.4" />
      <path d="M14 56 C29 20, 46 20, 60 60 C74 98, 91 98, 106 62" stroke="url(#koda-aside-g)" stroke-width="15.5" stroke-linecap="round" />
    </svg>
  </span>
  <span class="brand-name">Koda</span>
</div>

<style lang="less">
  .aside-logo {
    display: flex;
    flex: none;
    flex-flow: row nowrap;
    align-items: center;
    gap: 8px;
    padding: 16px 18px 10px;
    color: var(--journal-ink);
  }

  .brand-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--journal-accent);
  }

  .brand-name {
    font-family: var(--journal-serif);
    font-size: 22px;
    font-weight: 700;
    line-height: 1.15;
    letter-spacing: -0.02em;
    white-space: nowrap;
  }
</style>
