<script lang="ts">
  import { SKIN_LIST, type SkinMeta } from '@koda/theme/skins-meta.js'

  import { getSkinThumbUrl } from '@/modules/theme/skinAssets'
  import { selectSkin, skinState } from '@/modules/theme/skinController.svelte'
  import { t } from '@/plugins/i18n'

  const styleSkins = SKIN_LIST.filter((s) => s.group === 'style')
  const ipSkins = SKIN_LIST.filter((s) => s.group === 'ip')

  let failedThumbs = $state<Record<string, boolean>>({})

  const handleSelect = (skin: SkinMeta) => {
    void selectSkin(skin.id)
  }

  const markThumbFailed = (skinId: string) => {
    failedThumbs = { ...failedThumbs, [skinId]: true }
  }
</script>

<div class="skin-gallery">
  <section class="skin-section" aria-labelledby="skin-group-style">
    <h3 id="skin-group-style" class="group-title">{$t('settings.appearance.style_group')}</h3>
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
            <div class="mini-side" style:background={skin.side}>
              <span class="mini-dot" style:background={skin.accent}></span>
              <span class="mini-bar" style:background={skin.ink}></span>
              <span class="mini-bar short" style:background={skin.ink}></span>
            </div>
            <div class="mini-main">
              <div class="mini-title" style:background={skin.ink}></div>
              <div class="mini-card" style:background={skin.surface}>
                <span class="mini-pill" style:background={skin.accent}></span>
                <span class="mini-line" style:background={skin.ink}></span>
              </div>
              <div class="mini-line faint" style:background={skin.ink}></div>
            </div>
            {#if active}
              <span class="active-badge">{$t('settings.appearance.active')}</span>
            {/if}
          </div>
          <div class="card-meta">
            <span class="skin-name">{skin.name}</span>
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
      <h3 id="skin-group-ip" class="group-title">{$t('settings.appearance.ip_group')}</h3>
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
              <span class="accent-chip" style:background={skin.accent}></span>
              {#if active}
                <span class="active-badge">{$t('settings.appearance.active')}</span>
              {/if}
            </div>
            <div class="card-meta">
              <span class="skin-name">{skin.name}</span>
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
    gap: 24px;
    padding-top: 6px;
  }

  .skin-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .group-title {
    margin: 0;
    font-family: var(--journal-font-heading);
    font-size: 14px;
    font-weight: 650;
    letter-spacing: 0.04em;
    color: var(--journal-muted);
  }

  .skin-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(168px, 1fr));
    gap: 12px;
  }

  .skin-card {
    display: flex;
    flex-direction: column;
    padding: 0;
    overflow: hidden;
    text-align: left;
    color: var(--journal-ink);
    background: var(--journal-surface-glass);
    border: 1.5px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    cursor: pointer;
    transition:
      transform 0.16s ease,
      border-color 0.16s ease,
      box-shadow 0.16s ease;

    &:hover {
      transform: translateY(-2px);
      border-color: var(--journal-line-strong);
      box-shadow: var(--journal-shadow-sm);
    }

    &.active {
      border-color: var(--journal-accent);
      box-shadow:
        0 0 0 2px color-mix(in srgb, var(--journal-accent) 26%, transparent),
        var(--journal-shadow-sm);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .preview-canvas {
    position: relative;
    width: 100%;
    aspect-ratio: 16 / 9;
    overflow: hidden;
  }

  .style-preview {
    display: flex;
    flex-direction: row;
  }

  .mini-side {
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: 28%;
    height: 100%;
    padding: 10px 8px;
    border-right: 1px solid rgb(128 128 128 / 18%);
  }

  .mini-dot {
    width: 12px;
    height: 12px;
    border-radius: 999px;
  }

  .mini-bar {
    height: 5px;
    width: 82%;
    border-radius: 999px;
    opacity: 0.32;

    &.short {
      width: 58%;
      opacity: 0.2;
    }
  }

  .mini-main {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: center;
    gap: 7px;
    padding: 10px 10px;
  }

  .mini-title {
    width: 55%;
    height: 7px;
    border-radius: 999px;
    opacity: 0.72;
  }

  .mini-card {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 8px;
    border-radius: 6px;
    border: 1px solid rgb(128 128 128 / 18%);
  }

  .mini-pill {
    width: 18px;
    height: 7px;
    border-radius: 999px;
    flex: none;
  }

  .mini-line {
    height: 5px;
    width: 68%;
    border-radius: 999px;
    opacity: 0.42;

    &.faint {
      width: 44%;
      opacity: 0.22;
    }
  }

  .thumb-img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: right center;
  }

  .accent-chip {
    position: absolute;
    bottom: 7px;
    left: 8px;
    width: 12px;
    height: 12px;
    border-radius: 999px;
    border: 1.5px solid rgb(255 255 255 / 85%);
    box-shadow: 0 1px 4px rgb(0 0 0 / 30%);
  }

  .active-badge {
    position: absolute;
    top: 6px;
    right: 6px;
    padding: 2px 7px;
    font-size: 11px;
    font-weight: 650;
    line-height: 1.4;
    color: var(--journal-accent-ink);
    background: var(--journal-accent);
    border-radius: 999px;
    box-shadow: 0 2px 6px rgb(0 0 0 / 24%);
  }

  .card-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-top: 1px solid var(--journal-line);
  }

  .skin-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--journal-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .skin-tone {
    flex: none;
    font-size: 11px;
    color: var(--journal-muted);
  }
</style>
