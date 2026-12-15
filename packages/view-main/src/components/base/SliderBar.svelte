<script lang="ts">
  import { onMount } from 'svelte'

  let {
    value,
    step,
    min,
    max,
    disabled = false,
    deltaStep,
    'aria-label': arialabel,
    onchange,
  }: {
    value: number
    min: number
    max: number
    step?: number
    disabled?: boolean
    deltaStep?: number
    'aria-label'?: string
    onchange: (val: number) => void
  } = $props()

  const getDefaultStep = () => {
    const range = max - min
    return range === 0 ? 0 : range / 100
  }
  const getSlideStep = () => step ?? getDefaultStep()
  const getDeltaStep = () => deltaStep ?? step ?? getDefaultStep()
  const clamp = (val: number) => Math.min(max, Math.max(min, val))
  const snapToSlideStep = (val: number) => {
    const slideStep = getSlideStep()
    if (!slideStep) return clamp(val)
    const snapped = min + Math.round((val - min) / slideStep) * slideStep
    return clamp(snapped)
  }
  const countDecimals = (num: number) => {
    if (!isFinite(num) || num === 0) return 6
    const str = num.toString().toLowerCase()
    if (str.includes('e-')) {
      const [base, exp] = str.split('e-')
      const extra = Number(exp)
      return (base.split('.')[1]?.length ?? 0) + (Number.isFinite(extra) ? extra : 0)
    }
    return str.split('.')[1]?.length ?? 0
  }
  const formatValue = (val: number, refStep?: number) => {
    const decimals = countDecimals(refStep ?? getSlideStep())
    const precision = Math.min(8, Math.max(decimals, 6))
    return parseFloat(val.toFixed(precision))
  }
  const emitChange = (val: number, refStep?: number) => {
    onchange(formatValue(val, refStep))
  }

  let isDragging = $state(false)
  const sliderEvent = {
    isMsDown: false,
    msDownX: 0,
    msDownValue: 0,
  }
  let domSliderBar: HTMLElement

  let ratio = $derived.by(() => {
    const range = max - min
    if (!range) return 0
    return Math.min(1, Math.max(0, (value - min) / range))
  })

  const handleDown = (clientX: number, offsetX: number) => {
    sliderEvent.isMsDown = true
    isDragging = true
    sliderEvent.msDownX = clientX

    const width = domSliderBar.clientWidth || 1
    sliderEvent.msDownValue = Math.min(1, Math.max(0, offsetX / width))
    const val = snapToSlideStep(sliderEvent.msDownValue * (max - min) + min)
    emitChange(val, getSlideStep())
  }
  const handleSliderMsUp = () => {
    sliderEvent.isMsDown = false
    isDragging = false
  }
  const handleMove = (clientX: number) => {
    const width = domSliderBar.clientWidth || 1
    const val = snapToSlideStep(
      (sliderEvent.msDownValue + (clientX - sliderEvent.msDownX) / width) * (max - min) + min
    )
    emitChange(val, getSlideStep())
  }
  const handleWheel = (event: WheelEvent) => {
    if (disabled) return
    event.preventDefault()
    const _step = getDeltaStep()
    let val = clamp(value - (event.deltaY / 100) * _step)
    emitChange(val, _step)
  }
  const handleKeydown = (event: KeyboardEvent) => {
    if (disabled) return
    let _step = getDeltaStep()
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowDown':
        _step = -_step
      // eslint-disable-next-line no-fallthrough
      case 'ArrowRight':
      case 'ArrowUp':
        event.preventDefault()
        event.stopPropagation()
        emitChange(clamp(value + _step), _step)
        return
      case 'Home':
        event.preventDefault()
        event.stopPropagation()
        emitChange(min, _step)
        return
      case 'End':
        event.preventDefault()
        event.stopPropagation()
        emitChange(max, _step)
        return
      default:
        return
    }
  }

  const handleMouseDown = (event: MouseEvent) => {
    if (disabled) return
    const rect = (event.currentTarget as HTMLDivElement).getBoundingClientRect()
    handleDown(event.clientX, event.clientX - rect.left)
  }
  const handleTouchDown = (event: TouchEvent) => {
    if (disabled) return
    if (event.changedTouches.length) {
      event.preventDefault()
      const touch = event.changedTouches[0]
      let offsetX = touch.clientX - (event.currentTarget as HTMLDivElement).getBoundingClientRect().left
      handleDown(touch.clientX, offsetX)
    }
  }
  const handleMouseMove = (event: MouseEvent) => {
    if (!sliderEvent.isMsDown || disabled) return
    handleMove(event.clientX)
  }
  const handleTouchMove = (event: TouchEvent) => {
    if (event.changedTouches.length) {
      if (!sliderEvent.isMsDown || disabled) return
      event.preventDefault()
      const touch = event.changedTouches[0]
      handleMove(touch.clientX)
    }
  }

  onMount(() => {
    document.addEventListener('touchmove', handleTouchMove, { passive: false })
    document.addEventListener('touchend', handleSliderMsUp)
    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('mouseup', handleSliderMsUp)

    return () => {
      document.removeEventListener('touchmove', handleTouchMove)
      document.removeEventListener('touchend', handleSliderMsUp)
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleSliderMsUp)
    }
  })
</script>

<div class="slider" class:disabled class:dragging={isDragging}>
  <div class="slider-content">
    <div class="slider-bar" bind:this={domSliderBar} style:transform={`scaleX(${ratio})`}></div>
  </div>
  <div class="slider-thumb" style:left={`${ratio * 100}%`} aria-hidden="true"></div>
  <div
    class="slider-mask"
    role="slider"
    tabindex={disabled ? -1 : 0}
    aria-label={arialabel}
    aria-valuemin={min}
    aria-valuemax={max}
    aria-valuenow={value}
    aria-disabled={disabled}
    onwheel={handleWheel}
    onmousedown={handleMouseDown}
    ontouchstart={handleTouchDown}
    onkeydown={handleKeydown}
  ></div>
</div>

<style lang="less">
  .slider {
    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    width: 112px;
    height: 22px;
    padding: 0;

    &:hover:not(.disabled),
    &.dragging,
    &:focus-within {
      .slider-thumb {
        transform: translate(-50%, -50%) scale(1.1);
      }
    }

    &.disabled {
      opacity: 0.42;
      .slider-mask {
        cursor: not-allowed;
      }
    }
  }

  .slider-content {
    position: relative;
    width: 100%;
    height: 5px;
    overflow: hidden;
    background-color: var(--journal-line);
    border: 1px solid transparent;
    border-radius: 999px;
  }

  .slider-bar {
    position: absolute;
    inset: 0;
    background-color: var(--journal-accent);
    transform: scaleX(0);
    transform-origin: 0 50%;
    transition: transform 0.08s ease;
  }

  .slider-thumb {
    position: absolute;
    top: 50%;
    left: 0;
    width: 12px;
    height: 12px;
    pointer-events: none;
    background-color: var(--journal-surface);
    border: 2px solid var(--journal-accent);
    border-radius: 50%;
    box-shadow: 0 1px 2px rgba(50, 45, 41, 0.22);
    transform: translate(-50%, -50%) scale(1);
    transition: transform 0.14s ease;
  }

  .slider-mask {
    position: absolute;
    inset: 0;
    cursor: pointer;
    border-radius: var(--journal-radius-sm);

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  @media (forced-colors: active) {
    .slider-content {
      border: 1px solid CanvasText;
      background-color: Canvas;
    }
    .slider-bar {
      background-color: Highlight;
    }
    .slider-thumb {
      background-color: Highlight;
      border-color: CanvasText;
    }
  }
</style>
