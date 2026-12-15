import { appState } from '@/modules/app/store/state'

const transition1 = 'transform, opacity'
const transition2 = 'transform, opacity, top, left'

const computePosition = (dom: HTMLElement, rawX: number, rawY: number) => {
  const listWidth = dom.offsetWidth || dom.clientWidth || 160
  const listHeight = dom.offsetHeight || dom.clientHeight || 120
  const container = (dom.offsetParent as HTMLElement | null) ?? document.body
  const containerWidth = container.clientWidth || window.innerWidth
  const containerHeight = container.clientHeight || window.innerHeight
  const margin = 8

  let left = rawX - appState.rootOffsetX + 2
  let top = rawY - appState.rootOffsetY

  if (left + listWidth > containerWidth - margin) {
    left = Math.max(margin, containerWidth - listWidth - margin)
  }
  if (left < margin) left = margin

  const playBar = document.querySelector<HTMLElement>('.journal-bar')
  const playBarHeight = playBar ? playBar.offsetHeight : 0
  const maxBottom =
    playBarHeight > 0 && top < containerHeight - playBarHeight
      ? containerHeight - playBarHeight - margin
      : containerHeight - margin

  if (top + listHeight > maxBottom) {
    const flippedTop = rawY - appState.rootOffsetY - listHeight
    top = flippedTop >= margin ? flippedTop : Math.max(margin, maxBottom - listHeight)
  }
  if (top < margin) top = margin

  return { left, top }
}

export interface Position {
  x: number
  y: number
}

export const menuLocaltion = ({
  reactives,
  onHide,
}: {
  reactives: {
    visible: boolean
    location: Position
  }
  onHide: (restoreFocus?: boolean) => void
}) => {
  return (dom: HTMLElement) => {
    let show = false
    let timeout: number | null = null
    let focusRaf: number | null = null

    const clearHideTimeout = () => {
      if (timeout) {
        clearTimeout(timeout)
        timeout = null
      }
    }

    const cancelFocusRaf = () => {
      if (focusRaf != null) {
        cancelAnimationFrame(focusRaf)
        focusRaf = null
      }
    }

    const positionMenu = (location: Position) => {
      const { left, top } = computePosition(dom, location.x, location.y)
      dom.style.left = `${left}px`
      dom.style.top = `${top}px`
    }

    const focusMenu = () => {
      cancelFocusRaf()
      focusRaf = requestAnimationFrame(() => {
        focusRaf = null
        if (!show || !dom.isConnected) return
        if (!dom.contains(document.activeElement)) {
          dom.focus({ preventScroll: true })
        }
      })
    }

    const handleShow = (location: Position) => {
      show = true
      positionMenu(location)
      dom.style.opacity = '1'
      dom.style.transform = 'scale(1)'
      dom.style.pointerEvents = 'auto'
      focusMenu()
    }

    const handleHide = () => {
      cancelFocusRaf()
      dom.style.opacity = '0'
      dom.style.transform = 'scale(.95)'
      dom.style.pointerEvents = 'none'
      show = false
    }

    const handleFocusOut = (event: FocusEvent) => {
      if (!show) return
      if (timeout) clearTimeout(timeout)
      const next = event.relatedTarget as Node | null
      if (next && dom.contains(next)) return
      timeout = window.setTimeout(() => {
        timeout = null
        if (show && !dom.contains(document.activeElement)) onHide(false)
      }, 150)
    }

    const handleDocumentPointerDown = (event: PointerEvent) => {
      if (!show) return
      if (event.target === dom || dom.contains(event.target as Node)) return
      if (dom.style.transitionProperty != transition1) dom.style.transitionProperty = transition1
      onHide(false)
    }

    document.addEventListener('pointerdown', handleDocumentPointerDown, true)
    dom.addEventListener('focusout', handleFocusOut)

    $effect(() => {
      clearHideTimeout()
      if (reactives.visible === show) {
        if (show) {
          if (dom.style.transitionProperty != transition2) dom.style.transitionProperty = transition2
          positionMenu(reactives.location)
          focusMenu()
        }
      } else if (reactives.visible) {
        handleShow(reactives.location)
      } else {
        handleHide()
      }
    })

    return () => {
      clearHideTimeout()
      cancelFocusRaf()
      document.removeEventListener('pointerdown', handleDocumentPointerDown, true)
      dom.removeEventListener('focusout', handleFocusOut)
    }
  }
}
