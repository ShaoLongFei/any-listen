<div class="aside-logo" class:drag-no-any-modal={import.meta.env.VITE_IS_DESKTOP}>
  <span class="brand-mark" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="22" height="22">
      <use xlink:href="#icon-vinyl" />
    </svg>
  </span>
  <span class="brand-name">Any Listen</span>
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
