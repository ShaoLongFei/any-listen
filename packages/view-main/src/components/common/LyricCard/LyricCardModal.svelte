<script lang="ts">
  import { untrack } from 'svelte'
  import Modal from '@/components/material/Modal.svelte'
  import { appState } from '@/modules/app/store/state'
  import { musicInfo } from '@/modules/player/reactive.svelte'
  import { lyricLines } from '@/modules/lyric/reactive.svelte'
  import { lyricState } from '@/modules/lyric/store/state'
  import { showNotify } from '@/components/apis/notify'
  import { t } from '@/plugins/i18n'
  import {
    buildExcerptText,
    buildPostcardCoverUrls,
    POSTCARD_THEMES,
    renderLyricPostcardCanvas,
    type PostcardThemeId,
  } from './renderPostcard'

  let { visible = $bindable(false) }: { visible: boolean } = $props()

  let selectedIndices = $state<number[]>([])
  let customText = $state('')
  let themeId = $state<PostcardThemeId>('paper')
  let canvasEl = $state<HTMLCanvasElement | null>(null)
  let rendering = $state(false)

  const selectableLines = $derived(
    $lyricLines
      .map((item, idx) => ({ idx, text: (item.text || '').trim() }))
      .filter((item) => item.text.length > 0)
  )

  const activeLines = $derived.by(() => {
    if (selectableLines.length > 0) {
      const picked = selectedIndices
        .slice()
        .sort((a, b) => a - b)
        .map((i) => $lyricLines[i]?.text?.trim() ?? '')
        .filter(Boolean)
      if (picked.length > 0) return picked
    }
    return customText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
  })

  $effect(() => {
    if (!visible) return
    if (selectableLines.length > 0) {
      const curIdx = Math.max(0, lyricState.line)
      const nearPos = Math.max(
        0,
        selectableLines.findIndex((item) => item.idx >= curIdx)
      )
      const start = Math.max(0, Math.min(nearPos, Math.max(0, selectableLines.length - 3)))
      selectedIndices = selectableLines.slice(start, start + 3).map((item) => item.idx)
    } else {
      selectedIndices = []
      if (!untrack(() => customText)) {
        customText = $musicInfo.name ? `「${$musicInfo.name}」` : ''
      }
    }
  })

  $effect(() => {
    if (!visible || !canvasEl) return
    const targetCanvas = canvasEl
    const controller = new AbortController()
    const picCandidates = buildPostcardCoverUrls($musicInfo.pic, {
      proxyServerHost: appState.proxyServerHost,
      isWeb: Boolean(import.meta.env.VITE_IS_WEB),
    })
    const payload = {
      lines: activeLines,
      title: $musicInfo.name || 'Koda',
      singer: $musicInfo.singer || '',
      album: $musicInfo.album || '',
      pic: $musicInfo.pic || '',
      picCandidates,
      themeId,
      signal: controller.signal,
    }
    let cancelled = false
    rendering = true
    void renderLyricPostcardCanvas(targetCanvas, payload).finally(() => {
      if (!cancelled) rendering = false
    })
    return () => {
      cancelled = true
      controller.abort()
    }
  })

  const toggleIndex = (idx: number) => {
    if (selectedIndices.includes(idx)) {
      selectedIndices = selectedIndices.filter((i) => i !== idx)
      return
    }
    if (selectedIndices.length >= 6) {
      showNotify($t('play_detail.postcard_max_lines'))
      return
    }
    selectedIndices = [...selectedIndices, idx]
  }

  const handleSavePng = () => {
    if (!canvasEl) return
    try {
      const dataUrl = canvasEl.toDataURL('image/png')
      const a = document.createElement('a')
      const safeName = ($musicInfo.name || 'koda').replace(/[\\/:*?"<>|]/g, '_')
      a.download = `${safeName}-postcard.png`
      a.href = dataUrl
      a.click()
      showNotify($t('play_detail.postcard_saved'))
    } catch {
      showNotify($t('play_detail.postcard_save_failed'))
    }
  }

  const handleCopyText = async () => {
    const excerpt = buildExcerptText({
      lines: activeLines,
      title: $musicInfo.name || 'Koda',
      singer: $musicInfo.singer || '',
      album: $musicInfo.album || '',
    })
    try {
      await navigator.clipboard.writeText(excerpt)
      showNotify($t('play_detail.postcard_copied'))
    } catch {
      showNotify($t('play_detail.postcard_copy_failed'))
    }
  }

  const themeOptions: ReadonlyArray<{ id: PostcardThemeId; labelKey: Parameters<typeof $t>[0] }> = [
    { id: 'paper', labelKey: 'play_detail.postcard_theme_paper' },
    { id: 'ink', labelKey: 'play_detail.postcard_theme_ink' },
    { id: 'kraft', labelKey: 'play_detail.postcard_theme_kraft' },
  ]
</script>

<Modal bind:visible bgclose teleport="#root" maxwidth="860px" width="92vw">
  <div class="postcard-dialog">
    <header class="dialog-head">
      <div>
        <h3>{$t('play_detail.postcard_title')}</h3>
        <p>{$t('play_detail.postcard_subtitle')}</p>
      </div>
      <div class="theme-pills" role="radiogroup" aria-label={$t('play_detail.postcard_theme_label')}>
        {#each themeOptions as item (item.id)}
          {@const palette = POSTCARD_THEMES[item.id]}
          <button
            type="button"
            role="radio"
            aria-checked={themeId === item.id}
            class="theme-pill"
            class:active={themeId === item.id}
            onclick={() => {
              themeId = item.id
            }}
          >
            <span class="swatch" style:background={palette.bg} style:border-color={palette.frame}></span>
            <span>{$t(item.labelKey)}</span>
          </button>
        {/each}
      </div>
    </header>

    <div class="dialog-body">
      <div class="picker-col">
        {#if selectableLines.length > 0}
          <div class="picker-head">
            <span>{$t('play_detail.postcard_pick_hint')}</span>
            <span class="picked-count">{selectedIndices.length} / 6</span>
          </div>
          <div class="line-list scroll">
            {#each selectableLines as item (item.idx)}
              {@const checked = selectedIndices.includes(item.idx)}
              <button
                type="button"
                class="line-option"
                class:checked
                aria-pressed={checked}
                onclick={() => toggleIndex(item.idx)}
              >
                <span class="check-mark" aria-hidden="true">{checked ? '✓' : ''}</span>
                <span class="line-text">{item.text}</span>
              </button>
            {/each}
          </div>
        {:else}
          <div class="picker-head">
            <span>{$t('play_detail.postcard_custom_hint')}</span>
          </div>
          <textarea
            class="custom-input"
            rows="6"
            bind:value={customText}
            placeholder={$t('play_detail.postcard_custom_placeholder')}
          ></textarea>
        {/if}
      </div>

      <div class="preview-col">
        <div class="canvas-stage" class:is-rendering={rendering}>
          <canvas bind:this={canvasEl} class="preview-canvas"></canvas>
        </div>
        <div class="preview-actions">
          <button type="button" class="action-btn secondary" onclick={() => void handleCopyText()}>
            {$t('play_detail.postcard_copy_btn')}
          </button>
          <button type="button" class="action-btn primary" onclick={handleSavePng}>
            {$t('play_detail.postcard_save_btn')}
          </button>
        </div>
      </div>
    </div>
  </div>
</Modal>

<style lang="less">
  .postcard-dialog {
    display: flex;
    flex-flow: column nowrap;
    gap: 14px;
    padding: 18px 20px 20px;
    color: var(--journal-ink);
  }

  .dialog-head {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-bottom: 12px;
    border-bottom: 1px solid var(--journal-line);

    h3 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: 18px;
      font-weight: 700;
      color: var(--journal-ink);
    }

    p {
      margin: 2px 0 0;
      font-size: 12.5px;
      color: var(--journal-muted);
    }
  }

  .theme-pills {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .theme-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 28px;
    padding: 0 10px;
    font-size: 12px;
    color: var(--journal-ink);
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: 999px;
    cursor: pointer;
    transition:
      border-color 0.16s ease,
      background-color 0.16s ease,
      color 0.16s ease;

    &:hover {
      background: var(--journal-wash-soft);
    }

    &.active {
      color: var(--journal-accent);
      background: var(--journal-wash);
      border-color: var(--journal-accent);
      font-weight: 600;
    }
  }

  .swatch {
    width: 11px;
    height: 11px;
    border-radius: 50%;
    border: 1px solid;
  }

  .dialog-body {
    display: grid;
    grid-template-columns: minmax(220px, 1fr) minmax(260px, 340px);
    gap: 18px;
    min-height: 0;
  }

  .picker-col {
    display: flex;
    flex-flow: column nowrap;
    gap: 8px;
    min-height: 0;
  }

  .picker-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 12px;
    color: var(--journal-muted);
  }

  .picked-count {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    color: var(--journal-accent);
  }

  .line-list {
    display: flex;
    flex-flow: column nowrap;
    gap: 4px;
    max-height: 410px;
    overflow-y: auto;
    padding-right: 4px;
  }

  .line-option {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    width: 100%;
    padding: 7px 10px;
    font-family: var(--journal-serif);
    font-size: 13.5px;
    line-height: 1.45;
    text-align: left;
    color: var(--journal-ink);
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      background-color 0.14s ease,
      border-color 0.14s ease;

    &:hover {
      background: var(--journal-wash-soft);
    }

    &.checked {
      background: var(--journal-wash);
      border-color: color-mix(in srgb, var(--journal-accent) 30%, var(--journal-line));
      color: var(--journal-accent);
    }
  }

  .check-mark {
    flex: none;
    width: 16px;
    height: 16px;
    margin-top: 2px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-family: var(--journal-sans);
    font-size: 11px;
    font-weight: 700;
    border: 1px solid var(--journal-line-strong);
    border-radius: 3px;
    background: var(--journal-surface);
  }

  .line-option.checked .check-mark {
    background: var(--journal-accent);
    border-color: var(--journal-accent);
    color: var(--journal-accent-ink);
  }

  .line-text {
    flex: 1;
    min-width: 0;
  }

  .custom-input {
    width: 100%;
    padding: 10px 12px;
    font-family: var(--journal-serif);
    font-size: 14px;
    line-height: 1.6;
    color: var(--journal-ink);
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    resize: vertical;
  }

  .preview-col {
    display: flex;
    flex-flow: column nowrap;
    gap: 12px;
    align-items: center;
  }

  .canvas-stage {
    width: 100%;
    display: flex;
    justify-content: center;
    padding: 8px;
    background: var(--journal-surface-subtle);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    transition: opacity 0.15s ease;

    &.is-rendering {
      opacity: 0.72;
    }
  }

  .preview-canvas {
    display: block;
    width: 100%;
    max-height: 390px;
    object-fit: contain;
    border-radius: 3px;
    box-shadow: var(--journal-shadow-md);
  }

  .preview-actions {
    display: flex;
    width: 100%;
    gap: 8px;
  }

  .action-btn {
    flex: 1;
    height: 34px;
    padding: 0 12px;
    font-size: 13px;
    font-weight: 500;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition:
      background-color 0.16s ease,
      color 0.16s ease,
      border-color 0.16s ease;

    &.secondary {
      color: var(--journal-ink);
      background: var(--journal-surface);
      border: 1px solid var(--journal-line);

      &:hover {
        background: var(--journal-wash-soft);
        border-color: var(--journal-line-strong);
      }
    }

    &.primary {
      color: var(--journal-accent-ink);
      background: var(--journal-accent);
      border: 1px solid var(--journal-accent);

      &:hover {
        background: var(--journal-accent-hover);
      }
    }
  }

  @media (max-width: 680px) {
    .dialog-body {
      grid-template-columns: minmax(0, 1fr);
    }

    .line-list {
      max-height: 180px;
    }
  }
</style>
