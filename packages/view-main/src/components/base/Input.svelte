<script lang="ts">
  import { clipboardReadText } from '@/shared/ipc/app'
  import { onMount, tick } from 'svelte'
  import type { FocusEventHandler, HTMLInputTypeAttribute, KeyboardEventHandler } from 'svelte/elements'
  let {
    min = false,
    placeholder = '',
    disabled = false,
    readonly = false,
    error = false,
    value = $bindable(''),
    type = 'text',
    id,
    'aria-label': arialabel,
    trim = false,
    stopcontenteventpropagation = true,
    autopaste = true,
    onbeforechange,
    onchange = () => {},
    onsubmit = () => {},
    onkeydown = () => {},
    onblur = () => {},
    autofocus = false,
    class: className,
    autoflex = false,
  }: {
    id?: string
    class?: string
    'aria-label'?: string
    min?: boolean
    placeholder?: string
    disabled?: boolean
    readonly?: boolean
    error?: boolean | string
    value?: string
    type?: HTMLInputTypeAttribute
    trim?: boolean
    stopcontenteventpropagation?: boolean
    autopaste?: boolean
    autofocus?: boolean
    autoflex?: boolean
    onbeforechange?: (val: string) => string
    onchange?: (val: string) => void
    onsubmit?: (val: string) => void
    onkeydown?: KeyboardEventHandler<HTMLInputElement>
    onblur?: FocusEventHandler<HTMLInputElement>
  } = $props()

  let domInput: HTMLInputElement

  const handleInput = () => {
    if (readonly) {
      domInput.value = value
      return
    }
    let newValue = domInput.value
    if (trim) {
      newValue = newValue.trim()
      domInput.value = newValue
    }
    value = newValue
  }
  const handleKeyup = (event: KeyboardEvent) => {
    if (event.key != 'Enter' || event.isComposing) return
    onsubmit(domInput.value.trim())
  }
  export const focus = () => {
    domInput.focus()
  }
  const handleContextMenu = async (event: Event) => {
    if (stopcontenteventpropagation) event.stopPropagation()
    if (!autopaste || readonly || disabled) return
    if (domInput.selectionStart === null) return
    let str = await clipboardReadText()
    str = str.trim()
    str = str.replace(/\t|\n|\r/g, ' ')
    str = str.replace(/\s+/g, ' ')
    const text = domInput.value
    let newValue =
      text.substring(0, domInput.selectionStart) +
      str +
      text.substring(domInput.selectionEnd ?? domInput.selectionStart, text.length)
    if (onbeforechange) newValue = onbeforechange(newValue)
    domInput.value = newValue
    handleInput()
    onchange(domInput.value.trim())
  }

  onMount(() => {
    if (!autofocus) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let active = true
    void tick().then(() => {
      if (!active) return
      timer = setTimeout(() => {
        if (active) domInput?.focus()
      }, 100)
    })
    return () => {
      active = false
      if (timer) clearTimeout(timer)
    }
  })
</script>

<input
  bind:this={domInput}
  class={['input', className, { min, autoflex, error: Boolean(error) }]}
  {id}
  {type}
  {placeholder}
  {value}
  {disabled}
  {readonly}
  aria-label={arialabel}
  aria-invalid={error ? 'true' : undefined}
  {onkeydown}
  {onblur}
  oninput={handleInput}
  onchange={() => {
    if (readonly) return
    let newValue = domInput.value.trim()
    if (onbeforechange) newValue = onbeforechange(newValue)
    if (newValue !== domInput.value) {
      domInput.value = newValue
      handleInput()
    }
    onchange(newValue)
  }}
  onkeyup={handleKeyup}
  oncontextmenu={handleContextMenu}
  onwheel={() => {}}
/>

<style lang="less">
  .input {
    display: inline-block;
    width: var(--width, auto);
    min-height: 34px;
    padding: 6px 10px;
    font-size: 13.5px;
    line-height: 1.4;
    color: var(--journal-ink);
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    outline: none;
    user-select: text;
    transition:
      border-color 0.16s ease,
      background-color 0.16s ease,
      box-shadow 0.16s ease;

    &::-webkit-outer-spin-button,
    &::-webkit-inner-spin-button {
      margin: 0;
      appearance: none;
    }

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
    min-height: 28px;
    padding: 4px 8px;
    font-size: 12.5px;
  }

  .autoflex {
    flex: auto;
  }

  @media (forced-colors: active) {
    .input {
      border: 1px solid CanvasText;
      &:focus {
        outline: 2px solid Highlight;
        outline-offset: 1px;
        box-shadow: none;
      }
    }
  }
</style>
