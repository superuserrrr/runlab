import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { ChartNoAxesColumn, ChevronDown } from 'lucide-react'
import type { DistanceBarSeries } from './Chart'
import { Empty, Notice } from './Dashboard'
import { api, day, formatMetric, num, type Filters, type YearlyDistance } from './types'

const DistanceBars = lazy(() => import('./Chart').then(module => ({ default: module.DistanceBars })))
const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic']
const EMPTY_YEARS: YearlyDistance[] = []

export function AnnualSummary({ filters, set, example, revision, dark, today }: {
  filters: Filters; set: (patch: Partial<Filters>) => void; example: boolean; revision: number; dark: boolean; today: string
}) {
  const [monthly, setMonthly] = useState(false)
  const cutoff = filters.mode === 'ytd' ? filters.anchor
    : filters.mode === 'year' && filters.year === Number(today.slice(0, 4)) && !today.endsWith('-12-31') ? today : null
  const params = new URLSearchParams({ example: String(example) })
  if (cutoff) params.set('cutoff', cutoff)
  if (filters.surface) params.set('surface', filters.surface)
  if (filters.tag) params.set('tag', filters.tag)
  const url = '/yearly-distance?' + params
  const [result, setResult] = useState<{ url: string; years: YearlyDistance[]; error?: string }>()
  useEffect(() => {
    let active = true
    api<YearlyDistance[]>(url)
      .then(years => { if (active) setResult({ url, years }) })
      .catch(error => { if (active) setResult({ url, years: [], error: error.message }) })
    return () => { active = false }
  }, [url, revision])

  const current = result?.url === url ? result : null
  const history = current?.years || EMPTY_YEARS
  const year = filters.year
  const versus = filters.versus
  const comparing = year !== versus
  const years = [...new Set([year, versus, ...history.map(item => item.year)])].sort((a, b) => b - a)
  const primary = history.find(item => item.year === year)
  const secondary = history.find(item => item.year === versus)
  const monthCount = cutoff ? Number(cutoff.slice(5, 7)) : 12
  const labels = useMemo(() => monthly ? MONTHS.slice(0, monthCount) : history.map(item => String(item.year)),
    [monthly, monthCount, history])
  const bars = useMemo<DistanceBarSeries[]>(() => {
    const values = (item: YearlyDistance | undefined) => item?.months ?? Array<number>(monthCount).fill(0)
    if (monthly) return [{ name: String(year), values: values(primary), tone: 'main' },
      ...(comparing ? [{ name: String(versus), values: values(secondary), tone: 'previous' as const }] : [])]
    return [{ name: 'Distancia', values: history.map(item => item.km), tone: 'main',
      tones: history.map(item => item.year === year ? 'main' : item.year === versus ? 'previous' : 'neutral') }]
  }, [monthly, monthCount, year, versus, primary, secondary, comparing, history])
  const hasDistance = bars.some(series => series.values.some(value => value > 0))
  const subtitle = cutoff ? `Kilómetros hasta el ${day(cutoff, { day: 'numeric', month: 'long' })}`
    : monthly ? 'Kilómetros por mes' : 'Kilómetros por año natural'

  return <div className="annual-content">
    <div className="panel-heading annual-heading">
      <div><h2>Resumen anual</h2><p>{subtitle}</p></div>
      <div className="segments annual-segments" aria-label="Agrupar resumen anual">
        <button type="button" className={!monthly ? 'selected' : ''} aria-pressed={!monthly} onClick={() => setMonthly(false)}>Por año</button>
        <button type="button" className={monthly ? 'selected' : ''} aria-pressed={monthly} onClick={() => setMonthly(true)}>Por mes</button>
      </div>
    </div>
    {monthly && <div className="annual-month-totals">
      <div className="annual-year-total">
        <label className="select-shell">
          <span className="legend-dot orange" /><select aria-label="Año principal del resumen" value={year}
            onChange={event => {
              const next = Number(event.target.value)
              set({ year: next, versus: next === versus ? year : versus })
            }}>
            {years.map(option => <option key={option} value={option}>{option}</option>)}
          </select><ChevronDown size={13} />
        </label>
        {current && <strong>{num(primary?.km ?? 0, 1)} <small>km</small></strong>}
      </div>
      <span className="versus">vs.</span>
      <div className="annual-year-total">
        <label className="select-shell">
          <span className="legend-dot comparison-dot" /><select aria-label="Año de comparación del resumen" value={versus}
            onChange={event => {
              const next = Number(event.target.value)
              set({ versus: next, year: next === year ? versus : year })
            }}>
            {years.map(option => <option key={option} value={option}>{option}</option>)}
          </select><ChevronDown size={13} />
        </label>
        {current && <strong>{num(secondary?.km ?? 0, 1)} <small>km</small></strong>}
      </div>
    </div>}
    {current?.error ? <Notice message={current.error} error /> : !current ? <div className="annual-chart annual-loading" role="status">Cargando distancias…</div>
      : hasDistance ? <>
        <Suspense fallback={<div className="annual-chart" />}>
          <DistanceBars labels={labels} bars={bars} dark={dark} title={monthly ? 'Distancia por mes' : 'Distancia por año'}
            showValues={!monthly && labels.length <= 4} />
        </Suspense>
        <details className="chart-table">
          <summary>Ver distancias exactas</summary>
          <div className="table-scroll"><table>
            <thead><tr><th>{monthly ? 'Mes' : 'Año'}</th>{bars.map(bar => <th key={bar.tone}>{bar.name}</th>)}</tr></thead>
            <tbody>{labels.map((label, index) => <tr key={label}>
              <th scope="row">{label}</th>
              {bars.map(bar => <td key={bar.tone}>{formatMetric(bar.values[index], 'km')}</td>)}
            </tr>)}</tbody>
          </table></div>
        </details>
      </> : <Empty icon={<ChartNoAxesColumn size={21} />} title="Sin kilómetros registrados"
        note={history.length ? 'Prueba otros años o filtros.' : 'Importa tus carreras para ver la distancia por año.'} />}
  </div>
}
