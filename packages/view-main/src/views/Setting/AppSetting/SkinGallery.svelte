<script lang="ts">
  import {
    DEFAULT_DARK_SKIN_ID,
    DEFAULT_LIGHT_SKIN_ID,
    DEFAULT_SKIN_ID,
    SKIN_LIST,
    type SkinMeta,
  } from '@koda/theme/skins-meta.js'

  import { getSkinThumbUrl } from '@/modules/theme/skinAssets'
  import { selectSkin, skinState } from '@/modules/theme/skinController.svelte'
  import { t } from '@/plugins/i18n'

  const styleSkins = SKIN_LIST.filter((s) => s.group === 'style')
  const ipSkins = SKIN_LIST.filter((s) => s.group === 'ip')

  let failedThumbs = $state<Record<string, boolean>>({})

  const activeSkin = $derived(skinState.meta)
  const isDefault = $derived(skinState.id === DEFAULT_SKIN_ID)
  const flipTargetId = $derived(activeSkin.isDark ? DEFAULT_LIGHT_SKIN_ID : DEFAULT_DARK_SKIN_ID)

  const handleSelect = (skin: SkinMeta) => {
    void selectSkin(skin.id)
  }

  const markThumbFailed = (skinId: string) => {
    failedThumbs = { ...failedThumbs, [skinId]: true }
  }

  const materialLabelKey = (material: SkinMeta['material']) => {
    if (material === 'glass') return 'settings.appearance.material_glass'
    if (material === 'analog') return 'settings.appearance.material_analog'
    return 'settings.appearance.material_paper'
  }

  const previewHeadingFont = (fontStyle: SkinMeta['fontStyle']) => {
    if (fontStyle === 'serif') return "Georgia, 'Songti SC', 'Noto Serif CJK SC', serif"
    if (fontStyle === 'mono') return "'SF Mono', ui-monospace, Menlo, monospace"
    return "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Noto Sans CJK SC', sans-serif"
  }
</script>

<div class="skin-gallery">
  <section class="active-banner" aria-label={activeSkin.name}>
    <div class="active-thumb" style:background={activeSkin.previewGradient}>
      {#if activeSkin.hasBackdrop}
        {@const activeThumbUrl = getSkinThumbUrl(activeSkin.id, activeSkin.thumbFile)}
        {#if activeThumbUrl && !failedThumbs[activeSkin.id]}
          <img
            class="thumb-img"
            src={activeThumbUrl}
            alt={activeSkin.name}
            decoding="async"
            onerror={() => markThumbFailed(activeSkin.id)}
          />
        {/if}
      {:else}
        <div class="banner-specimen" style:color={activeSkin.ink} style:font-family={previewHeadingFont(activeSkin.fontStyle)}>
          Aa
        </div>
        <div class="banner-bar" style:background={activeSkin.progressGradient}></div>
      {/if}
    </div>

    <div class="active-copy">
      <div class="active-title-row">
        <h3 class="active-name">{activeSkin.name}</h3>
        <span class="meta-pill accent">{$t(materialLabelKey(activeSkin.material))}</span>
        <span class="meta-pill">{activeSkin.isDark ? $t('settings.appearance.dark') : $t('settings.appearance.light')}</span>
      </div>
      <p class="active-tagline">{activeSkin.tagline}</p>
    </div>

    <div class="active-actions">
      <button type="button" class="action-btn primary" onclick={() => void selectSkin(flipTargetId)}>
        {activeSkin.isDark ? $t('settings.appearance.quick_flip_day') : $t('settings.appearance.quick_flip_night')}
      </button>
      {#if !isDefault}
        <button type="button" class="action-btn ghost" onclick={() => void selectSkin(DEFAULT_SKIN_ID)}>
          {$t('settings.appearance.reset_default')}
        </button>
      {/if}
    </div>
  </section>

  <section class="skin-section" aria-labelledby="skin-group-style">
    <div class="section-head">
      <h3 id="skin-group-style" class="group-title">{$t('settings.appearance.style_group')}</h3>
      <span class="group-count">{styleSkins.length}</span>
    </div>
    <div class="skin-grid">
      {#each styleSkins as skin (skin.id)}
        {@const active = skinState.id === skin.id}
        <button
          type="button"
          class="skin-card style-card"
          class:active
          aria-pressed={active}
          onclick={() => handleSelect(skin)}
        >
          <div class="preview-canvas style-preview" style:background={skin.previewGradient}>
            <div class="mini-workspace">
              <div
                class="mini-side"
                style:background={skin.side}
                style:opacity={skin.material === 'glass' ? '0.86' : '1'}
              >
                <span class="mini-dot" style:background={skin.accentGradient}></span>
                <span class="mini-bar active-bar" style:background={skin.accent}></span>
                <span class="mini-bar" style:background={skin.ink}></span>
                <span class="mini-bar short" style:background={skin.ink}></span>
              </div>
              <div class="mini-main">
                <div
                  class="mini-specimen"
                  style:color={skin.ink}
                  style:font-family={previewHeadingFont(skin.fontStyle)}
                >
                  Aa 声章
                </div>
                <div
                  class="mini-card"
                  style:background={skin.surface}
                  style:border-radius={skin.radiusMd}
                  style:opacity={skin.material === 'glass' ? '0.88' : '1'}
                >
                  <span class="mini-pill" style:background={skin.accentGradient}></span>
                  <span class="mini-line" style:background={skin.ink}></span>
                </div>
              </div>
            </div>
            <div
              class="mini-playbar"
              style:background={skin.surface}
              style:opacity={skin.material === 'glass' ? '0.92' : '1'}
            >
              <span class="mini-play-btn" style:background={skin.accentGradient}></span>
              <span class="mini-progress-track">
                <span class="mini-progress-fill" style:background={skin.progressGradient}></span>
              </span>
            </div>
            {#if active}
              <span class="active-badge">{$t('settings.appearance.active')}</span>
            {/if}
          </div>
          <div class="card-meta">
            <div class="card-copy">
              <span class="skin-name">{skin.name}</span>
              <span class="skin-tagline">{skin.tagline}</span>
            </div>
            <span class="skin-tone">
              {skin.isDark ? $t('settings.appearance.dark') : $t('settings.appearance.light')}
            </span>
          </div>
        </button>
      {/each}
    </div>
  </section>

  {#if ipSkins.length > 0}
    <section class="skin-section" aria-labelledby="skin-group-ip">
      <div class="section-head">
        <h3 id="skin-group-ip" class="group-title">{$t('settings.appearance.ip_group')}</h3>
        <span class="group-count">{ipSkins.length}</span>
      </div>
      <div class="skin-grid">
        {#each ipSkins as skin (skin.id)}
          {@const active = skinState.id === skin.id}
          {@const thumbUrl = getSkinThumbUrl(skin.id, skin.thumbFile)}
          <button
            type="button"
            class="skin-card ip-card"
            class:active
            aria-pressed={active}
            onclick={() => handleSelect(skin)}
          >
            <div class="preview-canvas ip-preview" style:background={skin.previewGradient}>
              {#if thumbUrl && !failedThumbs[skin.id]}
                <img
                  class="thumb-img"
                  src={thumbUrl}
                  alt={skin.name}
                  loading="lazy"
                  decoding="async"
                  onerror={() => markThumbFailed(skin.id)}
                />
              {/if}
              <span class="accent-chip" style:background={skin.accentGradient}></span>
              {#if active}
                <span class="active-badge">{$t('settings.appearance.active')}</span>
              {/if}
            </div>
            <div class="card-meta">
              <div class="card-copy">
                <span class="skin-name">{skin.name}</span>
                <span class="skin-tagline">{skin.tagline}</span>
              </div>
              <span class="skin-tone">
                {skin.isDark ? $t('settings.appearance.dark') : $t('settings.appearance.light')}
              </span>
            </div>
          </button>
        {/each}
      </div>
    </section>
  {/if}
</div>

<style lang="less">
  .skin-gallery {
    display: flex;
    flex-direction: column;
    gap: 28px;
    padding-top: 6px;
  }

  .active-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px 18px;
    padding: 14px 16px;
    background: var(--journal-surface-glass);
    backdrop-filter: blur(var(--journal-glass-blur));
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-lg);
    box-shadow: var(--journal-surface-highlight);
  }

  .active-thumb {
    position: relative;
    flex: none;
    width: 84px;
    height: 54px;
    border-radius: var(--journal-radius-md);
    border: 1px solid color-mix(in srgb, var(--journal-ink) 14%, transparent);
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .banner-specimen {
    font-size: 20px;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1;
    opacity: 0.92;
  }

  .banner-bar {
    position: absolute;
    inset: auto 10px 8px;
    height: 3px;
    border-radius: 999px;
  }

  .active-copy {
    flex: 1 1 200px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .active-title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .active-name {
    margin: 0;
    font-family: var(--journal-font-heading);
    font-size: 16px;
    font-weight: 700;
    color: var(--journal-ink);
  }

  .active-tagline {
    margin: 0;
    font-size: 12.5px;
    color: var(--journal-muted);
  }

  .meta-pill {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    color: var(--journal-muted);
    background: var(--journal-wash-soft);
    border-radius: 999px;

    &.accent {
      color: var(--journal-accent);
      background: var(--journal-wash);
    }
  }

  .active-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 32px;
    padding: 5px 13px;
    font-size: 12.5px;
    font-weight: 600;
    border-radius: 999px;
    cursor: pointer;
    transition:
      transform 0.14s ease,
      background-color 0.16s ease,
      border-color 0.16s ease;

    &.primary {
      color: var(--journal-accent-ink);
      background: var(--journal-accent-gradient);
      border: 1px solid transparent;
      box-shadow: var(--journal-accent-glow);

      &:hover {
        background: var(--journal-accent-gradient-hover);
        transform: translateY(-1px);
      }
    }

    &.ghost {
      color: var(--journal-ink);
      background: transparent;
      border: 1px solid var(--journal-line-strong);

      &:hover {
        color: var(--journal-accent);
        background: var(--journal-wash-soft);
      }
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .skin-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .section-head {
    display: flex;
    align-items: baseline;
    gap: 8px;
  }

  .group-title {
    margin: 0;
    font-family: var(--journal-font-heading);
    font-size: 15px;
    font-weight: 700;
    letter-spacing: 0.01em;
    color: var(--journal-ink);
  }

  .group-count {
    font-family: var(--journal-mono);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-subtle);
  }

  .skin-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(194px, 1fr));
    gap: 14px;
  }

  .skin-card {
    display: flex;
    flex-direction: column;
    padding: 0;
    overflow: hidden;
    text-align: left;
    color: var(--journal-ink);
    background: var(--journal-surface-glass);
    backdrop-filter: blur(var(--journal-glass-blur));
    border: 1.5px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-surface-highlight);
    cursor: pointer;
    transition:
      transform 0.18s cubic-bezier(0.22, 1, 0.36, 1),
      border-color 0.16s ease,
      box-shadow 0.18s ease;

    &:hover {
      transform: translateY(-2px);
      border-color: var(--journal-line-strong);
      box-shadow: var(--journal-surface-highlight), var(--journal-shadow-sm);

      .thumb-img {
        transform: scale(1.04);
      }
    }

    &.active {
      border-color: var(--journal-accent);
      box-shadow:
        var(--journal-surface-highlight),
        0 0 0 2px color-mix(in srgb, var(--journal-accent) 26%, transparent);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .preview-canvas {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 10;
    overflow: hidden;
  }

  .style-preview {
    display: flex;
    flex-direction: column;
  }

  .mini-workspace {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .mini-side {
    display: flex;
    flex-direction: column;
    gap: 5px;
    width: 26%;
    height: 100%;
    padding: 10px 7px;
    border-right: 1px solid rgb(128 128 128 / 16%);
  }

  .mini-dot {
    width: 12px;
    height: 12px;
    border-radius: 999px;
    margin-bottom: 2px;
  }

  .mini-bar {
    height: 4px;
    width: 82%;
    border-radius: 999px;
    opacity: 0.28;

    &.active-bar {
      width: 90%;
      opacity: 0.85;
    }

    &.short {
      width: 56%;
      opacity: 0.18;
    }
  }

  .mini-main {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: center;
    gap: 7px;
    padding: 9px 11px;
    min-width: 0;
  }

  .mini-specimen {
    font-size: 13px;
    font-weight: 700;
    line-height: 1.1;
    letter-spacing: -0.02em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .mini-card {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    border: 1px solid rgb(128 128 128 / 18%);
  }

  .mini-pill {
    width: 18px;
    height: 6px;
    border-radius: 999px;
    flex: none;
  }

  .mini-line {
    height: 4px;
    width: 66%;
    border-radius: 999px;
    opacity: 0.42;
  }

  .mini-playbar {
    display: flex;
    align-items: center;
    gap: 7px;
    height: 22px;
    padding: 0 9px;
    border-top: 1px solid rgb(128 128 128 / 18%);
  }

  .mini-play-btn {
    width: 11px;
    height: 11px;
    border-radius: 50%;
    flex: none;
  }

  .mini-progress-track {
    position: relative;
    flex: 1;
    height: 3px;
    border-radius: 999px;
    background: rgb(128 128 128 / 24%);
    overflow: hidden;
  }

  .mini-progress-fill {
    display: block;
    width: 64%;
    height: 100%;
    border-radius: 999px;
  }

  .thumb-img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: right center;
    transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .accent-chip {
    position: absolute;
    bottom: 8px;
    left: 8px;
    width: 14px;
    height: 14px;
    border-radius: 999px;
    border: 1.5px solid rgb(255 255 255 / 88%);
    box-shadow: 0 2px 6px rgb(0 0 0 / 32%);
  }

  .active-badge {
    position: absolute;
    top: 7px;
    right: 7px;
    padding: 2px 8px;
    font-size: 10.5px;
    font-weight: 700;
    line-height: 1.45;
    color: var(--journal-accent-ink);
    background: var(--journal-accent-gradient);
    border-radius: 999px;
    box-shadow: 0 2px 8px rgb(0 0 0 / 28%);
  }

  .card-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 9px 11px;
    border-top: 1px solid var(--journal-line);
  }

  .card-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .skin-name {
    font-size: 13px;
    font-weight: 650;
    color: var(--journal-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .skin-tagline {
    font-size: 11px;
    color: var(--journal-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .skin-tone {
    flex: none;
    padding: 2px 6px;
    font-size: 10.5px;
    font-weight: 500;
    color: var(--journal-muted);
    background: var(--journal-wash-soft);
    border-radius: 999px;
  }
</style>
