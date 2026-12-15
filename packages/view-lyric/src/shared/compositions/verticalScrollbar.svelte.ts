import { onDomScrollSizeChanged, onDomSizeChanged } from '@any-listen/web'

export const verticalScrollbar = ({
  scrollbarWidth = '6px',
  offset = '4px',
  autoHide = true,
}: { scrollbarWidth?: string; offset?: string; autoHide?: boolean } = {}) => {
  return (dom: HTMLElement) => {
    dom.classList.add('hide-scrollbar')
    dom.style.overflowY = 'auto'
    dom.style.position = 'relative'

    const parentNode = dom.parentNode as HTMLElement
    if (parentNode && getComputedStyle(parentNode).position === 'static') {
      parentNode.style.position = 'relative'
    }

    const scrollbar = document.createElement('div')
    scrollbar.classList.add('custom-scrollbar')
    parentNode.appendChild(scrollbar)
    scrollbar.ariaHidden = 'true'
    scrollbar.style.width = scrollbarWidth
    scrollbar.style.right = offset
    if (!autoHide) scrollbar.classList.add('visible')

    const scrollbarThumb = document.createElement('div')
    scrollbarThumb.classList.add('custom-scrollbar-thumb')
    scrollbar.appendChild(scrollbarThumb)

    let scrollbarVisible = true
    let scrollbarHide = false
    let scrollbarThumbHide = false
    let isMouseEnter = false
    let isMsDown = false
    let scrollbarHeight = 0
    let containerHeight = 0
    let contentHeight = 0
    let scrollShowTimer: number | null = null

    const updateThumbPosition = () => {
      const maxScroll = contentHeight - containerHeight
      if (maxScroll <= 0) {
        scrollbarThumb.style.transform = 'translateY(0px)'
        return
      }
      const scrollPercentage = Math.min(1, Math.max(0, dom.scrollTop / maxScroll))
      const trackTravel = Math.max(0, containerHeight - scrollbarHeight)
      const scrollbarThumbTop = scrollPercentage * trackTravel
      scrollbarThumb.style.transform = `translateY(${scrollbarThumbTop}px)`
    }

    const showScrollbar = () => {
      isMouseEnter = true
      if (!scrollbarVisible) return
      scrollbar.classList.add('visible')
    }
    const hideScrollbar = () => {
      isMouseEnter = false
      if (!scrollbarVisible || !autoHide || isMsDown) return
      scrollbar.classList.remove('visible')
    }

    const updateScrollbar = () => {
      if (dom.scrollHeight === contentHeight && dom.clientHeight === containerHeight) return
      containerHeight = dom.clientHeight
      contentHeight = dom.scrollHeight
      if (dom.scrollHeight <= dom.clientHeight + 1) {
        if (scrollbarHide) return
        if (autoHide) {
          scrollbar.style.display = 'none'
          scrollbarVisible = false
          scrollbarHide = true
        } else if (!scrollbarThumbHide) {
          scrollbarThumbHide = true
          scrollbarThumb.style.display = 'none'
        }
      } else {
        if (scrollbarHide) {
          scrollbar.style.display = 'block'
          scrollbarHide = false
        }
        if (scrollbarThumbHide) {
          scrollbarThumb.style.display = 'block'
          scrollbarThumbHide = false
        }
        scrollbarVisible ||= true
        scrollbarHeight = Math.min(
          containerHeight,
          Math.ceil(Math.max(containerHeight * (containerHeight / contentHeight), 30))
        )
        scrollbarThumb.style.height = `${scrollbarHeight}px`
        updateThumbPosition()
        if (isMouseEnter || isMsDown) showScrollbar()
      }
    }

    const handleScroll = () => {
      updateThumbPosition()
      if (autoHide && scrollbarVisible) {
        scrollbar.classList.add('visible')
        if (scrollShowTimer != null) clearTimeout(scrollShowTimer)
        scrollShowTimer = window.setTimeout(() => {
          scrollShowTimer = null
          if (!isMouseEnter && !isMsDown) {
            scrollbar.classList.remove('visible')
          }
        }, 800)
      }
    }

    dom.addEventListener('scroll', handleScroll, { passive: true })
    let unsub = onDomSizeChanged(dom, updateScrollbar)
    let unsub2 = onDomScrollSizeChanged(dom, updateScrollbar)

    dom.addEventListener('mouseenter', showScrollbar)
    dom.addEventListener('mouseleave', hideScrollbar)
    scrollbar.addEventListener('mouseenter', showScrollbar)
    scrollbar.addEventListener('mouseleave', hideScrollbar)

    const handleScrollBarMsDown = (event: MouseEvent) => {
      if (event.target !== scrollbar || event.button !== 0) return
      event.preventDefault()

      const maxScroll = contentHeight - containerHeight
      const trackTravel = containerHeight - scrollbarHeight
      if (maxScroll <= 0 || trackTravel <= 0) return

      const scrollbarRect = scrollbar.getBoundingClientRect()
      const clickY = event.clientY - scrollbarRect.top
      const targetY = Math.min(trackTravel, Math.max(0, clickY - scrollbarHeight / 2))
      const scrollPercentage = targetY / trackTravel
      dom.scrollTop = scrollPercentage * maxScroll
    }
    scrollbar.addEventListener('mousedown', handleScrollBarMsDown)

    let startY = 0
    let startScrollTop = 0
    let prevUserSelect = ''
    const msDown = (e: MouseEvent) => {
      if (e.button !== 0) return
      e.preventDefault()
      isMsDown = true
      startY = e.clientY
      startScrollTop = dom.scrollTop
      prevUserSelect = document.body.style.userSelect
      document.body.style.userSelect = 'none'
      scrollbar.classList.add('visible')
    }
    const msMove = (e: MouseEvent) => {
      if (!isMsDown) return
      const maxScroll = contentHeight - containerHeight
      const trackTravel = Math.max(1, containerHeight - scrollbarHeight)
      if (maxScroll <= 0) return
      const deltaY = e.clientY - startY
      const nextScroll = startScrollTop + (deltaY / trackTravel) * maxScroll
      dom.scrollTop = Math.min(maxScroll, Math.max(0, nextScroll))
    }
    const msUp = () => {
      if (!isMsDown) return
      isMsDown = false
      document.body.style.userSelect = prevUserSelect
      if (autoHide && !isMouseEnter) {
        scrollbar.classList.remove('visible')
      }
    }
    scrollbarThumb.addEventListener('mousedown', msDown)
    document.addEventListener('mousemove', msMove)
    document.addEventListener('mouseup', msUp)

    const handleCtxMenu = (event: MouseEvent) => {
      event.preventDefault()
      scrollbar.style.pointerEvents = 'none'
      const elementUnderCursor = document.elementFromPoint(event.clientX, event.clientY)
      scrollbar.style.pointerEvents = 'auto'

      if (elementUnderCursor) {
        const newEvent = new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          view: window,
          clientX: event.clientX,
          clientY: event.clientY,
          button: event.button,
          buttons: event.buttons,
          relatedTarget: null,
          screenX: event.screenX,
          screenY: event.screenY,
        })
        elementUnderCursor.dispatchEvent(newEvent)
      }
    }
    scrollbar.addEventListener('contextmenu', handleCtxMenu)

    updateScrollbar()

    return () => {
      if (scrollShowTimer != null) clearTimeout(scrollShowTimer)
      if (isMsDown) {
        isMsDown = false
        document.body.style.userSelect = prevUserSelect
      }
      dom.classList.remove('hide-scrollbar')
      if (scrollbar.parentNode === parentNode) parentNode.removeChild(scrollbar)
      dom.removeEventListener('scroll', handleScroll)
      unsub()
      unsub2()
      dom.removeEventListener('mouseenter', showScrollbar)
      dom.removeEventListener('mouseleave', hideScrollbar)
      scrollbar.removeEventListener('mouseenter', showScrollbar)
      scrollbar.removeEventListener('mouseleave', hideScrollbar)

      scrollbar.removeEventListener('mousedown', handleScrollBarMsDown)
      scrollbarThumb.removeEventListener('mousedown', msDown)
      document.removeEventListener('mousemove', msMove)
      document.removeEventListener('mouseup', msUp)

      scrollbar.removeEventListener('contextmenu', handleCtxMenu)
    }
  }
}
