export interface TipElementLike {
  readonly nodeType?: number
  readonly tagName?: string
  readonly textContent?: string | null
  readonly parentElement?: TipElementLike | null
  readonly parentNode?: unknown
  getAttribute(name: string): string | null
  hasAttribute(name: string): boolean
}

export interface TipInfo<T extends TipElementLike = HTMLElement> {
  text: string
  clickHide: boolean
  el: T
}

export const TIP_SCOPE_ATTR = 'data-tip-scope'
export const BAR_TIP_SCOPE = 'bar'

const isButtonControl = (el: TipElementLike): boolean => {
  const tag = el.tagName?.toUpperCase() ?? ''
  if (tag === 'BUTTON') return true
  const role = el.getAttribute('role')?.trim().toLowerCase() ?? ''
  return role === 'button'
}

const asTipElement = (node: unknown): TipElementLike | null => {
  if (!node || typeof node !== 'object') return null
  return node as TipElementLike
}

const isWithinBarTipScope = (el: TipElementLike): boolean => {
  let current: TipElementLike | null = el
  while (current) {
    const tag = current.tagName?.toUpperCase() ?? ''
    if (tag === 'HTML' || tag === 'BODY') return false
    if (typeof current.getAttribute === 'function' && current.getAttribute(TIP_SCOPE_ATTR) === BAR_TIP_SCOPE) {
      return true
    }
    current = current.parentElement ?? asTipElement(current.parentNode)
  }
  return false
}

export const resolveTipInfo = <T extends TipElementLike>(startNode: T | null): TipInfo<T> | null => {
  let current: TipElementLike | null = startNode
  if (current && current.nodeType !== undefined && current.nodeType !== 1) {
    current = current.parentElement ?? asTipElement(current.parentNode)
  }

  while (current) {
    const tag = current.tagName?.toUpperCase() ?? ''
    if (tag === 'HTML' || tag === 'BODY') return null
    if (typeof current.getAttribute !== 'function' || typeof current.hasAttribute !== 'function') {
      current = current.parentElement ?? asTipElement(current.parentNode)
      continue
    }
    if (current.getAttribute('data-ignore-tip') != null) {
      return null
    }
    if (isButtonControl(current)) {
      if (!isWithinBarTipScope(current)) return null
      const text = current.getAttribute('aria-label')?.trim() ?? ''
      if (!text) return null
      const visibleText = current.textContent?.trim() ?? ''
      if (visibleText && visibleText === text) return null
      return {
        text,
        clickHide: current.hasAttribute('data-click-hide'),
        el: current as T,
      }
    }
    current = current.parentElement ?? asTipElement(current.parentNode)
  }

  return null
}
