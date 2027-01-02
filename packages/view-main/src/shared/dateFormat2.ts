import { dateFormat } from '@koda/common/utils'

export type RelativeDateKey = 'date_format_second' | 'date_format_minute' | 'date_format_hour'

export const formatRelativeDate = (
  time: number,
  translate: (key: RelativeDateKey, values: { num: number }) => string,
  now = Date.now()
): string => {
  const differ = Math.max(0, Math.trunc((now - time) / 1000))
  if (differ < 60) {
    return translate('date_format_second', { num: differ })
  } else if (differ < 3600) {
    return translate('date_format_minute', { num: Math.trunc(differ / 60) })
  } else if (differ < 86400) {
    return translate('date_format_hour', { num: Math.trunc(differ / 3600) })
  }
  return dateFormat(time)
}
