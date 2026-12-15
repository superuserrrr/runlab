import { lazy, Suspense, useEffect, useState } from 'react'
import { ArrowUpRight, Award, ChevronDown, Flag, RefreshCw, Timer, Trophy } from 'lucide-react'
import { Empty, Notice } from './Dashboard'
import { api, day, exactTime, pace, surfaces, time, type RecordEntry, type RecordProgression, type Surface } from './types'

const RecordChart = lazy(() => import('./Chart').then(module => ({ default: module.RecordChart })))
const dateStyle: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }

function RecordTrend({ milestones }: { milestones: RecordEntry[] }) {
  if (milestones.length < 2) return null
  const first = milestones[0].seconds
  const last = milestones[milestones.length - 1].seconds
  const points = milestones.map((mark, index) =>
    `${4 + 128 * index / (milestones.length - 1)},${12 + 48 * (mark.seconds - last) / (first - last)}`)
  return <svg className="record-trend" viewBox="0 0 136 70" fill="none" aria-hidden="true">
    <path d="M4 23H132M4 41H132M4 59H132" className="record-trend-grid" />
    <polyline points={points.join(' ')} stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    <circle cx="132" cy="12" r="3" fill="currentColor" />
  </svg>
}

function RecordCard({ item, active, select, open }: {
  item: RecordProgression; active: boolean; select: () => void; open: (id: number) => void
}) {
  const { best, milestones } = item
  const surface = surfaces.find(option => option.key === best.surface)?.name
  const Icon = best.distance >= 21098 ? Trophy : Award
  return <article className={`card record-card${active ? ' selected' : ''}`}>
    <button className="record-pick" type="button" aria-pressed={active} aria-label={`Ver progresión de ${best.label}`} onClick={select}>
      <RecordTrend milestones={milestones} />
      <span className="record-card-top">
        <span className="icon-box peach"><Icon size={16} strokeWidth={1.7} /></span>
        <span className="record-pace"><Timer size={12} /> {pace(best.seconds * 1000 / best.distance)} min/km</span>
      </span>
      <span className="record-label">{best.label}</span>
      <strong className="record-time">{time(best.seconds)}</strong>
      <span className="record-context">
        <span className="record-name" title={best.name}>{best.name}</span>
        <small>{day(best.started, dateStyle)} · {best.method}</small>
      </span>
    </button>
    <div className="record-card-footer"><span>{surface}</span>
      <button type="button" className="text-button record-activity" aria-label={`Ver actividad de ${best.label}`} onClick={() => open(best.id)}>
        Actividad <ArrowUpRight size={13} />
      </button></div>
  </article>
}

function RecordGoal({ selected }: { selected: RecordProgression }) {
  const { best, milestones } = selected
  const step = best.distance < 5000 ? 15 : best.distance < 21098 ? 60 : 300
  const target = Math.max(0, (Math.ceil(best.seconds / step) - 1) * step)
  const first = milestones[0].seconds
  const progress = 100 * (first - best.seconds) / (first - target)
  return <aside className="card detail-card record-goal">
    <div className="panel-heading"><div><h2>Objetivo sugerido</h2><p>{best.label}</p></div>
      <span className="icon-box peach"><Flag size={16} strokeWidth={1.75} /></span></div>
    {target > 0 ? <>
      <strong className="record-goal-time">Sub-{time(target)}</strong>
      <div className="record-goal-gap"><Timer size={14} /> A {exactTime(best.seconds - target)} del objetivo</div>
      {milestones.length > 1 && <>
        <div className="bar-track record-goal-bar" role="progressbar" aria-label="Progreso desde la primera marca"
          aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${progress}%` }} /></div>
        <div className="record-goal-scale"><span>Primera marca<br /><b>{exactTime(first)}</b></span><span>Objetivo<br /><b>{time(target)}</b></span></div>
      </>}
    </> : <p className="muted">Marca actual · {exactTime(best.seconds)}</p>}
  </aside>
}

export function Records({ example, revision, dark, lastSync, open }: {
  example: boolean; revision: number; dark: boolean; lastSync: string | null; open: (id: number) => void
}) {
  const [surface, setSurface] = useState<Surface | ''>('')
  const [distance, setDistance] = useState<number>()
  const params = new URLSearchParams({ example: String(example) })
  if (surface) params.set('surface', surface)
  const url = '/records?' + params
  const [result, setResult] = useState<{ url: string; records: RecordProgression[]; error?: string }>()
  useEffect(() => {
    let active = true
    api<RecordProgression[]>(url)
      .then(records => { if (active) setResult({ url, records }) })
      .catch(error => { if (active) setResult({ url, records: [], error: error.message }) })
    return () => { active = false }
  }, [url, revision])

  const current = result?.url === url ? result : null
  const records = current?.records || []
  const selected = records.find(item => item.best.distance === distance) || records[0]

  return <div className="records-view">
    <div className="record-toolbar">
      {!example && lastSync && <span className="record-sync"><RefreshCw size={13} /> Garmin sincronizado el {day(lastSync, dateStyle)}</span>}
      <div className="segments record-filters" role="group" aria-label="Superficie de los récords">
        {[{ key: '' as const, name: 'Todas' }, ...surfaces].map(option =>
          <button type="button" key={option.key} className={surface === option.key ? 'selected' : ''}
            aria-pressed={surface === option.key} onClick={() => setSurface(option.key)}>{option.name}</button>)}
      </div>
    </div>
    {current?.error ? <Notice message={current.error} error /> : selected ? <>
      <div className="record-grid">{records.map(item => <RecordCard key={item.best.distance} item={item}
        active={item === selected} select={() => setDistance(item.best.distance)} open={open} />)}</div>
      <div className="panel-heading record-section-heading">
        <div><h2>Progresión de récord personal</h2><p>Tiempo de cada nueva marca</p></div>
        <label className="select-shell">
          <select aria-label="Distancia de la progresión" value={selected.best.distance} onChange={event => setDistance(Number(event.target.value))}>
            {records.map(({ best }) => <option key={best.distance} value={best.distance}>{best.label}</option>)}
          </select><ChevronDown size={13} />
        </label>
      </div>
      <div className="record-progression-layout">
        <section className="card detail-card record-progression">
          <div className="record-progression-summary">
            <div><span>Mejor marca · {selected.best.label}</span><strong>{exactTime(selected.best.seconds)}</strong></div>
            {selected.milestones.length > 1 && <div className="record-improvement">
              <span>Desde la primera marca</span><strong>−{exactTime(selected.milestones[0].seconds - selected.best.seconds)}</strong></div>}
          </div>
          {selected.milestones.length > 1 ? <Suspense fallback={<div className="record-chart" />}>
            <RecordChart key={selected.best.distance} milestones={selected.milestones} dark={dark} />
          </Suspense> : <p className="record-first-mark">Primera marca registrada el {day(selected.best.started, dateStyle)}.</p>}
          <details className="chart-table">
            <summary>Ver historial de marcas</summary>
            <div className="table-scroll"><table>
              <thead><tr><th>Fecha</th><th>Tiempo</th><th>Actividad</th></tr></thead>
              <tbody>{[...selected.milestones].reverse().map(mark => <tr key={mark.id}>
                <td>{day(mark.started, dateStyle)}</td><td>{exactTime(mark.seconds)}</td>
                <td><button className="text-button" type="button" onClick={() => open(mark.id)}>{mark.name}</button></td>
              </tr>)}</tbody>
            </table></div>
          </details>
        </section>
        <RecordGoal selected={selected} />
      </div>
    </> : <section className="card detail-card">
      <Empty icon={<Award size={22} />} title={!current ? 'Cargando marcas…' : surface ? 'Sin récords para esta superficie' : 'Sin récords disponibles'}
        note={current && !surface ? 'Importa tus carreras para ver tus mejores parciales y tiempos por distancia.' : undefined} />
    </section>}
  </div>
}
