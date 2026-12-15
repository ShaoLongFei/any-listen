export const viewTypes = ['app', 'logs'] as const

export type ViewType = (typeof viewTypes)[number]
