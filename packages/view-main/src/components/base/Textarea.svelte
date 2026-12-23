<script lang="ts">
  import { clipboardReadText } from '@/shared/ipc/app'
  import { onMount, tick } from 'svelte'
  import type { FocusEventHandler } from 'svelte/elements'
  let {
    min = false,
    placeholder = '',
    disabled = false,
    error = false,
    value = $bindable(''),
    id,
    'aria-label': arialabel,
    trim = false,
    stopcontenteventpropagation = true,
    autopaste = true,
    onchange = () => {},
    onblur = () => {},
    autofocus = false,
    class: className,
  }: {
    id?: string
    class?: string
    'aria-label'?: string
    min?: boolean
    placeholder?: string
    disabled?: boolean
    error?: boolean | string
    value?: string
    trim?: boolean
    stopcontenteventpropagation?: boolean
    autopaste?: boolean
    autofocus?: boolean
    onchange?: (val: string) => void
    onblur?: FocusEventHandler<HTMLTextAreaElement>
  } = $props()

  let domInput: HTMLTextAreaElement

  const handleInput = () => {
    let newValue = domInput.value
    if (trim) {
      newValue = newValue.trim()
      domInput.value = newValue
    }
    value = newValue
  }
  export const focus = () => {
    domInput.focus()
  }
  const handleContextMenu = async (event: Event) => {
    if (stopcontenteventpropagation) event.stopPropagation()
    if (!autopaste || disabled) return
    if (domInput.selectionStart === null) return
    let str = await clipboardReadText()
    str = str.trim()
    str = str.replace(/\t|\n|\r/g, ' ')
    str = str.replace(/\s+/g, ' ')
    const text = domInput.value
    const newValue =
      text.substring(0, domInput.selectionStart) +
      str +
      text.substring(domInput.selectionEnd ?? domInput.selectionStart, text.length)
    domInput.value = newValue
    handleInput()
    onchange(domInput.value.trim())
  }

  onMount(() => {
    if (!autofocus) return
    let active = true
    void tick().then(() => {
      if (active) domInput?.focus()
    })
    return () => {
      active = false
    }
  })
</script>

<textarea
  bind:this={domInput}
  class={['textarea', className, { min, error: Boolean(error) }]}
  {id}
  {placeholder}
  {value}
  {disabled}
  aria-label={arialabel}
  aria-invalid={error ? 'true' : undefined}
  {onblur}
  oninput={handleInput}
  onchange={() => {
    onchange(domInput.value.trim())
  }}
  oncontextmenu={handleContextMenu}
></textarea>

<style lang="less">
  .textarea {
    display: block;
    min-width: 130px;
    max-width: 100%;
    min-height: 84px;
    height: 96px;
    padding: 8px 10px;
    font-size: 13.5px;
    line-height: 1.55;
    color: var(--journal-ink);
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    outline: none;
    resize: vertical;
    user-select: text;
    transition:
      border-color 0.16s ease,
      background-color 0.16s ease,
      box-shadow 0.16s ease;

    &:hover:not(:disabled):not(:focus) {
      border-color: var(--journal-line-strong);
    }

    &:focus {
      border-color: var(--journal-accent);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--journal-accent) 16%, transparent);
    }

    &.error {
      border-color: var(--journal-danger);
      &:focus {
        border-color: var(--journal-danger);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--journal-danger) 18%, transparent);
      }
    }

    &:disabled {
      cursor: not-allowed;
      opacity: 0.48;
      background-color: var(--journal-side);
    }
  }

  .min {
    padding: 6px 8px;
    font-size: 12.5px;
  }

  @media (forced-colors: active) {
    .textarea {
      border: 1px solid CanvasText;
      &:focus {
        outline: 2px solid Highlight;
        outline-offset: 1px;
        box-shadow: none;
      }
    }
  }
</style>
