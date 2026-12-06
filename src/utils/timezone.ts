/**
 * Business Timezone & Cash Closing Schedule Helpers
 * Anchored explicitly to America/Mexico_City so sales & daily closings never
 * roll over prematurely at 6:00 PM local time (00:00 UTC).
 */

export const BUSINESS_TIMEZONE = 'America/Mexico_City'
export const CLOSING_SCHEDULE_HOUR = 20 // 8:00 PM local time
export const CLOSING_SCHEDULE_MINUTE = 0
export const CLOSING_SCHEDULE_LABEL = '8:00 PM (20:00 hrs)'

function getTimeZoneParts(date: Date, timeZone: string = BUSINESS_TIMEZONE) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })

  const parts = formatter.formatToParts(date)
  const map: Record<string, number> = {}
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value)
    }
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === 24 ? 0 : map.hour,
    minute: map.minute,
    second: map.second,
  }
}

function getTimeZoneOffsetMs(date: Date, timeZone: string = BUSINESS_TIMEZONE): number {
  const p = getTimeZoneParts(date, timeZone)
  const asUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0)
  const roundedDateMs = Math.floor(date.getTime() / 1000) * 1000
  return asUtcMs - roundedDateMs
}

/**
 * Returns YYYY-MM-DD in America/Mexico_City.
 * Preserves bare YYYY-MM-DD strings without UTC shifting.
 */
export function getBusinessDateString(input: Date | string = new Date()): string {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return input.trim()
  }
  const date = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(date.getTime())) {
    return getBusinessDateString(new Date())
  }
  const p = getTimeZoneParts(date, BUSINESS_TIMEZONE)
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`
}

/**
 * Returns a Date shifted by `days` days from a YYYY-MM-DD business date string.
 */
export function shiftBusinessDateString(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const ref = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0))
  return getBusinessDateString(ref)
}

/**
 * Returns exact UTC Date boundaries [startDate, endDate] covering the full
 * calendar day (00:00:00.000 to 23:59:59.999) in America/Mexico_City.
 */
export function getBusinessDayRange(dateInput?: Date | string): {
  dateStr: string
  startDate: Date
  endDate: Date
} {
  const dateStr = getBusinessDateString(dateInput || new Date())
  const [y, m, d] = dateStr.split('-').map(Number)
  const noonRef = new Date(Date.UTC(y, m - 1, d, 12, 0, 0, 0))
  const offsetMs = getTimeZoneOffsetMs(noonRef, BUSINESS_TIMEZONE)

  const startDate = new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - offsetMs)
  const endDate = new Date(Date.UTC(y, m - 1, d, 23, 59, 59, 999) - offsetMs)

  return { dateStr, startDate, endDate }
}

/**
 * Returns exact UTC Date boundaries for a range of business date strings [fromStr, toStr].
 */
export function getBusinessDateRange(fromStr: string, toStr: string): {
  startDate: Date
  endDate: Date
} {
  const { startDate } = getBusinessDayRange(fromStr)
  const { endDate } = getBusinessDayRange(toStr)
  return { startDate, endDate }
}

/**
 * Returns current time info in America/Mexico_City and closing schedule status (8:00 PM).
 */
export function getBusinessTimeInfo(now: Date = new Date()): {
  dateStr: string
  hour: number
  minute: number
  formattedTime: string
  formattedDate: string
  isClosingTimeReached: boolean
  minutesUntilClosing: number
} {
  const parts = getTimeZoneParts(now, BUSINESS_TIMEZONE)
  const dateStr = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
  const currentMinutes = parts.hour * 60 + parts.minute
  const closingMinutes = CLOSING_SCHEDULE_HOUR * 60 + CLOSING_SCHEDULE_MINUTE

  return {
    dateStr,
    hour: parts.hour,
    minute: parts.minute,
    formattedTime: now.toLocaleTimeString('es-MX', {
      timeZone: BUSINESS_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }),
    formattedDate: now.toLocaleDateString('es-MX', {
      timeZone: BUSINESS_TIMEZONE,
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }),
    isClosingTimeReached: currentMinutes >= closingMinutes,
    minutesUntilClosing: Math.max(0, closingMinutes - currentMinutes),
  }
}

export function getBusinessHour(dateInput: Date | string): number {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput)
  if (Number.isNaN(date.getTime())) return 0
  return getTimeZoneParts(date, BUSINESS_TIMEZONE).hour
}

export function formatBusinessDateTime(
  input: Date | string | number = new Date(),
  options: Intl.DateTimeFormatOptions = { dateStyle: 'short', timeStyle: 'short' }
): string {
  const date = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('es-MX', { timeZone: BUSINESS_TIMEZONE, ...options })
}

export function formatBusinessTime(
  input: Date | string | number = new Date(),
  options: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' }
): string {
  const date = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(date.getTime())) return '--:--'
  return date.toLocaleTimeString('es-MX', { timeZone: BUSINESS_TIMEZONE, ...options })
}

export function formatBusinessShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  if (!y || !m || !d) return dateStr
  const ref = new Date(Date.UTC(y, m - 1, d, 12, 0, 0))
  return ref.toLocaleDateString('es-MX', {
    timeZone: BUSINESS_TIMEZONE,
    month: 'short',
    day: 'numeric',
  })
}
