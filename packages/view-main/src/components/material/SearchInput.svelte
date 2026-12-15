<script lang="ts">
  import { tick } from 'svelte'
  import { clipboardReadText } from '@/shared/ipc/app'
  import { t } from '@/plugins/i18n'

  interface ListItem { id: string; title: string; label?: string; desc?: string }
  let {
    placeholder, oninput, onsubmit, onlistclick, history = [], onhistoryremove, onhistoryclear,
  }: {
    placeholder: string
    oninput?: (text: string) => void
    onsubmit: (text: string) => void
    onlistclick?: (index: number, id: string) => void
    history?: string[]
    onhistoryremove?: (value: string) => void
    onhistoryclear?: () => void
  } = $props()

  let root: HTMLDivElement
  let domInput: HTMLInputElement
  let rows: HTMLDivElement
  let text = $state('')
  let open = $state(false)
  let managing = $state(false)
  let selectIndex = $state(-1)
  let list = $state<ListItem[]>([])
  let composing = false
  const uid = $props.id()
  function historyKey(event: KeyboardEvent) {
    if ([' ', 'Enter'].includes(event.key)) event.stopPropagation()
  }
  const showHistory = $derived(!text.trim() && history.length > 0)

  function close() {
    open = false
    managing = false
    selectIndex = -1
  }
  function choose(index: number) {
    const item = list[index]
    if (!item) return
    domInput.focus()
    close()
    onlistclick?.(index, item.id)
  }
  function submit() {
    if (composing) return
    if (open && selectIndex >= 0) return choose(selectIndex)
    close()
    onsubmit(text.trim())
  }
  function keydown(event: KeyboardEvent) {
    if (composing || event.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') {
      event.preventDefault()
      submit()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!list.length || showHistory) return
      event.preventDefault()
      open = true
      if (event.key === 'ArrowDown') selectIndex = (selectIndex + 1) % list.length
      else selectIndex = selectIndex === -1 ? list.length - 1 : selectIndex - 1
      void tick().then(() => rows?.children[selectIndex]?.scrollIntoView({ block: 'nearest' }))
    }
  }
  async function paste() {
    const value = (await clipboardReadText()).trim().replace(/\s+/g, ' ')
    if (domInput.selectionStart === null) return
    domInput.setRangeText(value, domInput.selectionStart, domInput.selectionEnd ?? domInput.selectionStart, 'end')
    text = domInput.value
    open = true
    oninput?.(text)
  }
  export const focus = () => { domInput?.focus(); open = true }
  export const setText = (value: string) => { text = value }
  export const setList = (items: ListItem[]) => { list = items; selectIndex = -1 }
</script>

<svelte:window onpointerdown={(event) => { if (!root.contains(event.target as Node)) close() }}
  onkeydown={(event) => {
    if (root.contains(event.target as Node) && event.key === 'Escape' && !composing && !event.isComposing && event.keyCode !== 229) { domInput.focus(); close() }
  }} />
<div class="search-input no-drag" bind:this={root} role="search" aria-label={placeholder}
  onfocusout={(event) => { if (!root.contains(event.relatedTarget as Node)) close() }}>
  <div class="field">
    <input bind:this={domInput} bind:value={text} {placeholder} aria-label={placeholder}
      role="combobox" aria-autocomplete="list" aria-controls={`${uid}-suggestions`}
      aria-expanded={open && !showHistory && list.length > 0}
      aria-activedescendant={open && selectIndex >= 0 ? `${uid}-option-${selectIndex}` : undefined}
      onfocus={() => { open = true }} onclick={() => { open = true }}
      oncompositionstart={() => { composing = true }} oncompositionend={() => { composing = false }}
      oninput={(event) => { open = true; managing = false; oninput?.(event.currentTarget.value) }} onkeydown={keydown} oncontextmenu={paste} />
    {#if text}
      <button type="button" class="clear" aria-label={$t('btn_clear')} onclick={() => {
        text = ''; setList([]); domInput.focus(); open = true; oninput?.(''); onsubmit('')
      }}><svg viewBox="0 0 24 24" aria-hidden="true"><use href="#icon-window-close" /></svg></button>
    {/if}
    <button type="button" class="submit" aria-label={$t('btn_submit')} onclick={submit}>
      <svg viewBox="0 0 30.239 30.239" aria-hidden="true"><use href="#icon-search" /></svg>
    </button>
  </div>
  {#if open && showHistory}
    <div class="popover history" role="group" aria-label={$t('search.history.title')}>
      <div class="heading">
        <strong>{$t('search.history.title')}</strong>
        {#if managing}
          <button type="button" onkeydown={historyKey} onkeyup={historyKey} onclick={() => { domInput.focus(); onhistoryclear?.(); close() }}>{$t('search.history.clear')}</button>
        {/if}
        <button type="button" onkeydown={historyKey} onkeyup={historyKey} aria-pressed={managing} onclick={() => { managing = !managing }}>
          {$t(managing ? 'search.history.done' : 'search.history.manage')}
        </button>
      </div>
      <div class="chips">
        {#each history as value (value)}
          <button type="button" onkeydown={historyKey} onkeyup={historyKey} class="chip" aria-label={managing ? `${$t('search.history.remove')} ${value}` : value}
            onclick={() => {
              domInput.focus()
              if (managing) { if (history.length === 1) managing = false; onhistoryremove?.(value) }
              else { text = value; close(); onsubmit(value) }
            }}><span>{value}</span>{#if managing}<span aria-hidden="true">×</span>{/if}</button>
        {/each}
      </div>
    </div>
  {/if}
  <div class="popover suggestions" role="listbox" id={`${uid}-suggestions`} aria-label={placeholder}
    bind:this={rows} hidden={!open || showHistory || !list.length}>
    {#each list as item, index (index)}
      <button type="button" role="option" id={`${uid}-option-${index}`} aria-selected={selectIndex === index}
        tabindex="-1" onclick={() => choose(index)}>
        <span class="item-title">{item.title}</span>
        {#if item.label}<small>{item.label}</small>{/if}
        {#if item.desc}<span class="desc">{item.desc}</span>{/if}
      </button>
    {/each}
  </div>
</div>

<style>
  .search-input { position: relative; flex: 1; min-width: 0; }
  .field {
    display: flex; align-items: center; height: 34px; box-sizing: border-box; padding: 2px;
    color: var(--journal-ink); background: var(--journal-surface);
    border: 1px solid var(--journal-line); border-radius: var(--journal-radius-md);
    transition: border-color 0.16s ease, box-shadow 0.16s ease;
  }
  .field:hover { border-color: var(--journal-line-strong); }
  .field:focus-within {
    border-color: var(--journal-accent);
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--journal-accent) 16%, transparent);
  }
  input {
    min-width: 0; flex: 1; height: 100%; padding: 0 9px; color: inherit; caret-color: var(--journal-accent);
    font: inherit; font-size: 13.5px; outline: none; border: 0; background: transparent; user-select: text;
  }
  input::placeholder, small, .desc { color: var(--journal-muted); }
  button { color: var(--journal-accent); background: transparent; border: 0; font: inherit; cursor: pointer; }
  button:hover { background: var(--journal-wash-soft); }
  button:focus-visible { outline: 2px solid var(--journal-focus); outline-offset: -2px; }
  .field button { display: grid; place-items: center; flex: none; height: 100%; width: 30px; border-radius: var(--journal-radius-sm); }
  .clear { color: var(--journal-muted); }
  .clear:hover { color: var(--journal-ink); }
  svg { width: 15px; height: 15px; }
  .submit { color: var(--journal-accent-ink); background: var(--journal-accent); }
  .submit:hover { background: var(--journal-accent-hover); }
  .submit:focus-visible { outline-color: var(--journal-accent-ink); }
  .popover {
    position: absolute; top: calc(100% + 6px); inset-inline: 0; z-index: 50; box-sizing: border-box;
    max-height: min(42vh, 20rem); overflow: auto; overscroll-behavior: contain; padding: 6px;
    color: var(--journal-ink); background: var(--journal-surface);
    border: 1px solid var(--journal-line); border-radius: var(--journal-radius-md);
    box-shadow: var(--journal-shadow-md);
  }
  .history { padding: 8px 10px 10px; }
  .heading, .chips, .chip { display: flex; align-items: center; gap: 6px; }
  .heading { margin-bottom: 8px; font-size: 12px; color: var(--journal-muted); }
  .heading strong { flex: 1; font-weight: 600; color: var(--journal-ink); }
  .heading button { padding: 2px 6px; border-radius: var(--journal-radius-xs); font-size: 12px; }
  .chips { flex-wrap: wrap; }
  .chip {
    max-width: 100%; padding: 3px 9px; color: var(--journal-ink); background: var(--journal-paper);
    border: 1px solid var(--journal-line); border-radius: var(--journal-radius-sm);
    line-height: 19px; font-size: 12.5px; transition: background-color 0.14s ease, border-color 0.14s ease;
  }
  .chip:hover { background: var(--journal-wash-soft); border-color: var(--journal-line-strong); }
  .chip span, .item-title, small, .desc { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .suggestions button {
    display: grid; grid-template-columns: minmax(0, 1fr) auto; width: 100%; align-items: baseline;
    gap: 2px 8px; padding: 7px 9px; border-radius: var(--journal-radius-sm); text-align: left;
    font-size: 13px; color: var(--journal-ink);
  }
  .suggestions button[aria-selected='true'] { color: var(--journal-accent); font-weight: 600; background: var(--journal-wash); }
  .suggestions small { max-width: 16ch; font-size: 12px; }
  .desc { grid-column: 1 / -1; font-size: 12px; }
</style>
