export type Surface = 'asfalto' | 'trail' | 'cinta' | 'pista'
export type Tag = 'race' | 'barefoot'
export type Period = 'year' | 'ytd' | 'quarter' | 'month' | 'week' | 'custom'
export type Metric = 'km' | 'count' | 'pace' | 'seconds' | 'elevation' | 'accumulated'
export type View = 'desk' | 'compare' | 'activities' | 'calendar' | 'races' | 'records' | 'settings' | 'vo2'
export type Panel = 'evolution' | 'goal' | 'annual' | 'recent' | 'terrain'

export const surfaces: { key: Surface; name: string; color: string }[] = [
  { key: 'asfalto', name: 'Asfalto', color: '#e8916c' },
  { key: 'trail', name: 'Trail', color: '#79a391' },
  { key: 'cinta', name: 'Cinta', color: '#9299c5' },
  { key: 'pista', name: 'Pista', color: '#d4a857' },
]

export interface Run {
  id: number
  started: string
  name: string
  surface: Surface
  distance: number
  seconds: number
  elevation: number | null
  vo2_max?: number | null
  race: boolean
  barefoot: boolean
  competition: string
  laps: { distance: number; seconds: number; elevation?: number }[]
  bests: Record<string, number>
}

export interface Vo2Estimate {
  id: number
  started: string
  name: string
  surface: Surface
  vo2_max: number
}

export const vo2Unit = 'mL·kg⁻¹·min⁻¹'
export const formatVo2 = (value: number) => vo2Number.format(value)
const vo2Number = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 2 })

export interface Totals {
  km: number
  count: number
  pace: number | null
  seconds: number
  elevation: number | null
}

export interface Point extends Totals {
  start: string
  end: string
  label: string
  accumulated: number
}

export interface Comparison {
  start: string
  end: string
  compare_start: string
  compare_end: string
  primary: Point[]
  secondary: Point[]
  total: PeriodTotals
  previous: PeriodTotals
  same_date: boolean
  week_aligned: boolean
}

interface PeriodTotals extends Totals {
  days: number
  km_per_week: number
  count_per_week: number
  elevation_per_week: number | null
}

export const usesWeeklyRate = (data: Comparison) =>
  Math.max(data.total.days, data.previous.days) > Math.min(data.total.days, data.previous.days) * 1.1

export interface YearlyDistance {
  year: number
  km: number
  months: number[]
}

export interface RecordEntry {
  distance: number
  label: string
  seconds: number
  method: string
  id: number
  name: string
  started: string
  surface: Surface
}

export interface RecordProgression {
  best: RecordEntry
  milestones: RecordEntry[]
}

export interface Overview {
  years: number[]
  year: number
  year_km: number
  goal: number | null
  surfaces: Record<Surface, Totals>
  recent: Run[]
  records: RecordEntry[]
}

export interface CompetitionDistance {
  meters: number
  label: string
  minimum: number
  maximum: number
}

export interface ServerStatus {
  today: string
  count: number
  last_sync: string | null
  last_import: string | null
  garmin: boolean
  garmin_managed: boolean
  garmin_verified: string | null
  preview_demo: boolean
  competition_distance_tolerance: number
  competition_distances?: CompetitionDistance[]
}

export interface Changed {
  added: number
  updated: number
  unchanged: number
  skipped: number
}

export interface Filters {
  mode: Period
  year: number
  versus: number
  anchor: string
  start: string
  end: string
  compare_start: string
  compare_end: string
  surface: Surface | ''
  tag: Tag | ''
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api' + url, init)
  if (!response.ok) {
    if (response.status === 401 && !url.startsWith('/auth/')) window.dispatchEvent(new Event('runlab-session-expired'))
    const body = await response.json().catch(() => null)
    throw new Error(typeof body?.detail === 'string' ? body.detail : 'No se ha podido completar la solicitud.')
  }
  return response.json()
}

export const num = (value: number, precision = 0) => new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: precision,
  maximumFractionDigits: precision,
  useGrouping: 'always',
}).format(value)

export const time = (value: number | null, full = false) => {
  if (value === null) return '—'
  const seconds = Math.round(value)
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const rest = String(seconds % 60).padStart(2, '0')
  return hours || full ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

export function exactTime(seconds: number) {
  const hundredths = Math.round(seconds * 100)
  const fraction = hundredths % 100
  return time(Math.floor(hundredths / 100)) + (fraction ? `,${String(fraction).padStart(2, '0')}` : '')
}

export const pace = (value: number | null) => value === null ? '—' :
  `${Math.floor(Math.round(value) / 60)}:${String(Math.round(value) % 60).padStart(2, '0')}`

export const day = (value: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) =>
  new Intl.DateTimeFormat('es-ES', options).format(new Date(value.slice(0, 10) + 'T12:00:00'))

export function query(filters: Filters, example: boolean) {
  const params = new URLSearchParams({ example: String(example) })
  for (const [key, value] of Object.entries(filters)) {
    if (key === 'anchor' && filters.mode === 'year') continue
    if (value && (filters.mode === 'custom' || !['start', 'end', 'compare_start', 'compare_end'].includes(key))) {
      params.set(key, String(value))
    }
  }
  return params.toString()
}

export const metrics: { key: Metric; name: string }[] = [
  { key: 'km', name: 'Distancia' }, { key: 'accumulated', name: 'Acumulado' },
  { key: 'count', name: 'Carreras' }, { key: 'pace', name: 'Ritmo' },
  { key: 'seconds', name: 'Tiempo' }, { key: 'elevation', name: 'Desnivel' },
]

export function formatMetric(value: number | null | undefined, metric: Metric, precise = true) {
  if (value == null) return '—'
  if (metric === 'km' || metric === 'accumulated') return num(value, precise ? 3 : 0) + ' km'
  if (metric === 'pace') return pace(value) + (precise ? ' min/km' : '')
  if (metric === 'seconds') return precise ? time(value, true) : num(value / 3600) + ' h'
  if (metric === 'elevation') return num(value, precise ? 1 : 0) + ' m'
  return num(value)
}
