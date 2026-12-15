import { lazy, Suspense, useState, type DragEvent, type ReactNode } from 'react'
import {
  Activity, ArrowDownRight, ArrowRight, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight,
  Flag, Footprints, GripHorizontal, Mountain, MoveDiagonal, Plus, Route, Timer, TriangleAlert,
} from 'lucide-react'
import {
  day, formatMetric, metrics, num, pace, surfaces, usesWeeklyRate, type Comparison, type Filters, type Metric, type Overview,
  type Panel, type Period, type Run, type Surface,
} from './types'

const EvolutionChart = lazy(() => import('./Chart').then(module => ({ default: module.EvolutionChart })))

export function PageHeading({ title, subtitle, actions, variant = '' }: {
  title: string; subtitle: string; actions: ReactNode; variant?: string
}) {
  return <div className={`page-heading ${variant}`}>
    <div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
    <div className="page-actions">{actions}</div>
  </div>
}

export const periods: { key: Period; name: string }[] = [
  { key: 'week', name: 'Semana' }, { key: 'month', name: 'Mes' }, { key: 'quarter', name: 'Trimestre' },
  { key: 'year', name: 'Año' }, { key: 'ytd', name: 'Acumulado' }, { key: 'custom', name: 'Personalizado' },
]

export function PeriodToolbar({ filters, years, set, advanced }: {
  filters: Filters; years: number[]; set: (patch: Partial<Filters>) => void; advanced: boolean
}) {
  const options = [...new Set([filters.year, filters.versus, filters.year - 1, ...years])].sort((a, b) => b - a)
  return <>
    <div className="period-toolbar">
      <div className="segments" aria-label="Tipo de periodo">
        {periods.map(period => <button key={period.key} type="button" aria-pressed={filters.mode === period.key}
          className={filters.mode === period.key ? 'selected' : ''} onClick={() => set({ mode: period.key })}>{period.name}</button>)}
      </div>
      {(filters.mode === 'year' || filters.mode === 'ytd') && <div className="year-controls">
        <label className="select-shell main-year"><span className="legend-dot orange" /><select aria-label="Año principal"
          value={filters.year} onChange={event => {
            const year = Number(event.target.value)
            set({ year, versus: year - 1 })
          }}>{options.map(year => <option key={year} value={year}>{year}</option>)}</select><ChevronDown size={13} /></label>
        <span className="versus">vs.</span>
        <label className="select-shell previous-year"><span className="legend-line" /><select aria-label="Año de comparación"
          value={filters.versus} onChange={event => set({ versus: Number(event.target.value) })}>
          {options.map(year => <option key={year} value={year} disabled={year === filters.year}>{year}</option>)}</select><ChevronDown size={13} /></label>
      </div>}
      {['week', 'month', 'quarter'].includes(filters.mode) && <div className="year-controls">
        <label className="select-shell"><input aria-label="Fecha del periodo" type="date" value={filters.anchor}
          onChange={event => {
            const date = event.target.value
            if (date) {
              const year = Number(date.slice(0, 4))
              set({ anchor: date, year, versus: year - 1 })
            }
          }} /></label>
        <label className="select-shell previous-year"><span className="versus">vs.</span><select aria-label="Año de comparación"
          value={filters.versus} onChange={event => set({ versus: Number(event.target.value) })}>
          {options.map(year => <option key={year} value={year} disabled={year === filters.year}>{year}</option>)}</select><ChevronDown size={13} /></label>
      </div>}
    </div>
    {(filters.mode === 'custom' || filters.mode === 'ytd' || advanced) && <div className="advanced-filters">
      {filters.mode === 'custom' && <>
        <label>Desde<input type="date" value={filters.start} onChange={event => set({ start: event.target.value })} /></label>
        <label>Hasta<input type="date" value={filters.end} onChange={event => set({ end: event.target.value })} /></label>
        <label>Comparar desde<input type="date" value={filters.compare_start} onChange={event => set({ compare_start: event.target.value })} /></label>
        <label>Comparar hasta<input type="date" value={filters.compare_end} onChange={event => set({ compare_end: event.target.value })} /></label>
      </>}
      {filters.mode === 'ytd' && <label>Hasta el día<input aria-label="Fecha de corte" type="date" value={filters.anchor}
        onChange={event => event.target.value && set({ anchor: event.target.value })} /></label>}
      {advanced && <>
        <label>Superficie<select aria-label="Superficie" value={filters.surface} onChange={event => set({ surface: event.target.value as Surface | '' })}>
          <option value="">Todas</option>{surfaces.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}
        </select></label>
        <label>Etiqueta<select aria-label="Etiqueta" value={filters.tag} onChange={event => set({ tag: event.target.value as Filters['tag'] })}>
          <option value="">Todas</option><option value="race">Cursas</option><option value="barefoot">Barefoot</option>
        </select></label>
      </>}
    </div>}
  </>
}

export function MetricCards({ data, select }: { data: Comparison | null; select: (metric: Metric) => void }) {
  const reference = data?.previous
  const current = data?.total
  const perWeek = data ? usesWeeklyRate(data) : false
  const entries = [
    { key: 'km', label: perWeek ? 'Distancia por semana' : 'Distancia total', icon: Route, tone: 'peach', unit: 'km',
      number: perWeek ? current?.km_per_week : current?.km, previous: perWeek ? reference?.km_per_week : reference?.km,
      total: current?.km, comparison: 'distancia' },
    { key: 'count', label: perWeek ? 'Carreras por semana' : 'Carreras', icon: Footprints, tone: 'blue', unit: '',
      number: perWeek ? current?.count_per_week : current?.count, previous: perWeek ? reference?.count_per_week : reference?.count,
      total: current?.count, comparison: 'carreras' },
    { key: 'pace', label: 'Ritmo medio', icon: Timer, tone: 'violet', unit: 'min/km',
      number: current?.pace, previous: reference?.pace, total: undefined, comparison: 'ritmo' },
    { key: 'elevation', label: perWeek ? 'Desnivel por semana' : 'Desnivel positivo', icon: Mountain, tone: 'green', unit: 'm',
      number: perWeek ? current?.elevation_per_week : current?.elevation, previous: perWeek ? reference?.elevation_per_week : reference?.elevation,
      total: current?.elevation, comparison: 'desnivel' },
  ] as const
  return <div className="metric-grid">
    {entries.map(item => {
      const difference = item.number != null && item.previous ? (item.number - item.previous) / item.previous * 100 : null
      const percent = difference !== null && Math.abs(difference) < 0.05 ? 0 : difference
      const favorable = percent !== null && (item.key === 'pace' ? percent < 0 : percent > 0)
      const value = item.number == null ? '—' : item.key === 'pace' ? pace(item.number) : num(item.number, item.key === 'km' || perWeek ? 1 : 0)
      const unreferenced = !reference?.count || item.previous == null ? 'Sin datos de referencia'
        : item.previous === 0 ? 'Sin referencia porcentual · Base 0' : 'Sin datos del periodo'
      const direction = item.key === 'pace' ? (favorable ? 'más rápido' : 'más lento')
        : `${favorable ? 'más' : 'menos'} ${item.comparison}${perWeek ? ' por semana' : ''}`
      const comparison = percent === null ? unreferenced : percent === 0 ? 'Sin variación frente al periodo comparado'
        : `${num(Math.abs(percent), 1)} % ${direction} que en el periodo comparado`
      const Arrow = percent !== null && percent < 0 ? ArrowDownRight : ArrowUpRight
      return <button key={item.key} className="metric-card" onClick={() => select(item.key)}
        aria-label={`${item.label}, ${value} ${item.unit}${data ? `. ${comparison}` : ''}`}>
        <span className="metric-label"><span className={`icon-box ${item.tone}`}><item.icon size={16} strokeWidth={1.9} /></span>{item.label}</span>
        <span className="metric-number">{value} {item.unit && <small>{item.unit}</small>}</span>
        {data && (percent !== null ? <span className={`metric-change ${favorable ? 'positive' : ''}`}>
          {percent === 0 ? <span className="neutral-trend" aria-hidden="true">·</span> : <Arrow size={13} aria-hidden="true" />}
          {percent > 0 ? '+' : percent < 0 ? '−' : ''}{num(Math.abs(percent), 1)} % <span>vs. periodo comparado</span></span>
          : <span className="metric-change">{unreferenced}</span>)}
        {perWeek && item.total != null && <span className="metric-total">{num(item.total, item.key === 'km' ? 1 : 0)}{item.unit && ` ${item.unit}`} en total</span>}
      </button>
    })}
  </div>
}

export function Empty({ icon = <Activity size={21} />, title, note, action }: {
  icon?: ReactNode; title: string; note?: string; action?: ReactNode
}) {
  return <div className="empty"><span className="empty-icon">{icon}</span><strong>{title}</strong>
    {note && <span>{note}</span>}{action}</div>
}

export function Evolution({ data, dark, metric, setMetric, mode }: {
  data: Comparison | null; dark: boolean; metric: Metric; setMetric: (metric: Metric) => void; mode: Period
}) {
  const [style, setStyle] = useState<'area' | 'bars' | null>(null)
  const chartStyle = style ?? (metric === 'count' ? 'bars' : 'area')
  const firstLabel = data ? (mode === 'year' || mode === 'ytd' ? data.start.slice(0, 4) :
    `${day(data.start)} – ${day(data.end)} ${data.end.slice(0, 4)}`) : 'Principal'
  const secondLabel = data ? (mode === 'year' || mode === 'ytd' ? data.compare_start.slice(0, 4) :
    `${day(data.compare_start)} – ${day(data.compare_end)} ${data.compare_end.slice(0, 4)}`) : 'Comparación'
  const subtitle = data?.same_date
    ? data.end.slice(5) === data.compare_end.slice(5)
      ? `Hasta el ${day(data.end)} de cada año`
      : `Hasta el ${day(data.end)} y el ${day(data.compare_end)}`
    : 'Comparación entre periodos'
  return <div className="evolution-content">
    <div className="panel-heading evolution-heading">
      <div><h2>Evolución de carrera</h2><p>{subtitle}</p></div>
      <div className="evolution-controls">
        <label className="select-shell metric-select"><select aria-label="Métrica de la gráfica" value={metric}
          onChange={event => setMetric(event.target.value as Metric)}>
          {metrics.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}</select><ChevronDown size={13} /></label>
        <label className="select-shell metric-select"><select aria-label="Tipo de gráfica de evolución" value={chartStyle}
          onChange={event => setStyle(event.target.value as 'area' | 'bars')}>
          <option value="area">Área</option><option value="bars">Barras</option></select><ChevronDown size={13} /></label>
      </div>
    </div>
    <div className="chart-legend"><span><i className="legend-dot orange" />{firstLabel}</span>
      <span><i className={chartStyle === 'bars' ? 'legend-dot comparison-dot' : 'legend-line'} />{secondLabel}</span></div>
    {data && (data.total.count > 0 || data.previous.count > 0) ? <>
      <Suspense fallback={<div className="evolution-chart" />}>
        <EvolutionChart key={chartStyle} data={data} metric={metric} dark={dark} bar={chartStyle === 'bars'} />
      </Suspense>
      <details className="chart-table"><summary>Ver valores de la gráfica</summary><div className="table-scroll">
        <table><thead><tr><th>Periodo principal</th><th>{firstLabel}</th><th>Periodo comparado</th><th>{secondLabel}</th></tr></thead>
          <tbody>{Array.from({ length: Math.max(data.primary.length, data.secondary.length) }, (_, index) => {
            const a = data.primary[index]
            const b = data.secondary[index]
            const interval = (point: typeof a | undefined) => !point ? '—' :
              point.start === point.end ? day(point.start) : `${day(point.start)} – ${day(point.end)}`
            return <tr key={index}><td>{interval(a)}</td><td>{formatMetric(a?.[metric], metric)}</td>
              <td>{interval(b)}</td><td>{formatMetric(b?.[metric], metric)}</td></tr>
          })}</tbody></table>
      </div></details>
    </> : <Empty title="Sin carreras en este periodo" note="Importa tu historial o elige otro intervalo." />}
  </div>
}

export function GoalPanel({ data, edit }: { data: Overview | null; edit: () => void }) {
  const km = data?.year_km ?? 0
  const goal = data?.goal
  const percent = goal ? km / goal * 100 : 0
  return <div className="goal-content">
    <div className="panel-heading"><div><h2>Objetivo anual</h2><p>{data?.year || 'Distancia recorrida'}</p></div>
      <button className="icon-btn subtle" title={goal ? 'Editar objetivo' : 'Fijar objetivo'} aria-label={goal ? 'Editar objetivo' : 'Fijar objetivo'}
        onClick={edit}><Flag size={17} /></button></div>
    {goal ? <>
      <div className="goal-ring" role="img" aria-label={`Objetivo completado al ${num(percent, 1)} %`}>
        <svg viewBox="0 0 170 170" aria-hidden="true">
          <circle className="ring-base" cx="85" cy="85" r="73" />
          <circle className="ring-progress" cx="85" cy="85" r="73" pathLength="100"
            strokeDasharray={`${Math.min(percent, 100)} 100`} transform="rotate(-90 85 85)" />
        </svg>
        <div><strong>{num(percent, 1)}<small>%</small></strong><span>completado</span></div>
      </div>
      <div className="goal-totals"><div><strong>{num(km, 1)} <small>km</small></strong><span>Recorridos</span></div>
        <div><strong>{num(goal, goal % 1 ? 1 : 0)} <small>km</small></strong><span>Objetivo</span></div></div>
    </> : <Empty icon={<Flag size={21} />} title="Sin objetivo para este año"
      action={<button className="btn small" onClick={edit}><Plus size={14} /> Fijar objetivo</button>} />}
  </div>
}

export function RunLine({ run, open }: { run: Run; open: (id: number) => void }) {
  const surface = surfaces.find(item => item.key === run.surface)!
  return <button className="run-line" onClick={() => open(run.id)}>
    <span className={`run-icon surface-${run.surface}`}>{run.surface === 'trail' ? <Mountain size={16} /> : <Footprints size={16} />}</span>
    <span className="run-name"><strong>{run.name}</strong><span>{day(run.started)} · {surface.name}
      {run.race ? ' · Cursa' : ''}{run.barefoot ? ' · Barefoot' : ''}</span></span>
    <strong className="run-km">{num(run.distance / 1000, 2)} <small>km</small></strong><ChevronRight size={15} className="run-arrow" />
  </button>
}

export function Recent({ data, seeAll, open }: { data: Overview | null; seeAll: () => void; open: (id: number) => void }) {
  return <div className="recent-content">
    <div className="panel-heading"><div><h2>Últimas carreras</h2><p>Actividad reciente</p></div>
      <button className="text-button" onClick={seeAll}>Ver todas <ArrowRight size={14} /></button></div>
    {data?.recent.length ? <div className="recent-list">{data.recent.slice(0, 4).map(run => <RunLine key={run.id} run={run} open={open} />)}</div> :
      <Empty title="Aún no hay carreras" />}
  </div>
}

export function Terrain({ data, choose }: { data: Overview | null; choose: (surface: Surface) => void }) {
  const [active, setActive] = useState<Surface | null>(null)
  const max = data?.year_km || 1
  return <div className="terrain-content">
    <div className="panel-heading"><div><h2>Por superficie</h2><p>Distancia en {data?.year || 'el año'}</p></div><Mountain size={17} className="subtle-icon" /></div>
    <div className="terrain-list">{surfaces.map(item => {
      const km = data?.surfaces[item.key].km ?? 0
      return <button key={item.key} className="terrain-row" onMouseEnter={() => setActive(item.key)}
        onMouseLeave={() => setActive(null)} onFocus={() => setActive(item.key)} onBlur={() => setActive(null)}
        onClick={() => choose(item.key)} aria-label={`${item.name}, ${num(km, 2)} km. Ver comparativa.`}>
        <span className="terrain-label"><span><i style={{ background: item.color }} />{item.name}</span>
          <strong>{num(km, active === item.key ? 2 : 1)} <small>km</small></strong></span>
        <span className="bar-track"><span style={{ width: `${km / max * 100}%`, background: item.color }} /></span>
      </button>
    })}</div>
  </div>
}

export function Widget({ id, size, edit, move, resize, reorder, children }: {
  id: Panel; size: number; edit: boolean; move: (id: Panel, offset: number) => void;
  resize: (id: Panel) => void; reorder: (from: Panel, to: Panel) => void; children: ReactNode
}) {
  const [drag, setDrag] = useState(false)
  const drop = (event: DragEvent) => {
    event.preventDefault()
    const source = event.dataTransfer.getData('text/runlab-panel') as Panel
    if (source && source !== id) reorder(source, id)
    setDrag(false)
  }
  return <section className={`card widget widget-${id} size-${size}${drag ? ' drag-target' : ''}`}
    onDragOver={edit ? event => { event.preventDefault(); setDrag(true) } : undefined}
    onDragLeave={edit ? event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDrag(false) } : undefined}
    onDrop={edit ? drop : undefined}>
    {edit && <div className="widget-tools">
      <span draggable className="drag-handle" title="Arrastrar panel"
        onDragStart={event => { event.dataTransfer.setData('text/runlab-panel', id); event.dataTransfer.effectAllowed = 'move' }}>
        <GripHorizontal size={17} /></span>
      <button className="icon-btn" aria-label="Mover panel antes" title="Mover antes" onClick={() => move(id, -1)}><ChevronLeft size={15} /></button>
      <button className="icon-btn" aria-label="Mover panel después" title="Mover después" onClick={() => move(id, 1)}><ChevronRight size={15} /></button>
      <button className="icon-btn" aria-label="Cambiar tamaño del panel" title="Cambiar tamaño" onClick={() => resize(id)}><MoveDiagonal size={15} /></button>
    </div>}
    {children}
  </section>
}

export function Notice({ message, error = false }: { message: string; error?: boolean }) {
  return <div className={`notice${error ? ' error' : ''}`} role={error ? 'alert' : 'status'}>
    {error ? <TriangleAlert size={16} /> : <Activity size={16} />}{message}
  </div>
}
