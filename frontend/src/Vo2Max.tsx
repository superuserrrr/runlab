import { lazy, Suspense, useEffect, useState } from 'react'
import { ArrowUpRight, Cloud, Info, Wind } from 'lucide-react'
import { Empty, Notice } from './Dashboard'
import { api, day, formatVo2, num, surfaces, vo2Unit, type Vo2Estimate } from './types'

const Vo2Chart = lazy(() => import('./Chart').then(module => ({ default: module.Vo2Chart })))
const periods = [{ months: 3, label: '3 meses' }, { months: 6, label: '6 meses' },
  { months: 12, label: '12 meses' }, { months: 0, label: 'Todo' }]
const dateStyle: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
const dateLabel = (started: string) => day(started, dateStyle)

function firstMonth(latest: string, months: number) {
  const first = new Date(latest.slice(0, 7) + '-01T12:00:00Z')
  first.setUTCMonth(first.getUTCMonth() - months + 1)
  return first.toISOString().slice(0, 10)
}

function deltaLabel(value: number) {
  const magnitude = formatVo2(Math.abs(value))
  return (value > 0 ? '+' : value < 0 ? '−' : '') + magnitude
}

export function Vo2Max({ example, revision, dark, garmin, openActivity, openSettings }: {
  example: boolean; revision: number; dark: boolean; garmin: boolean; openActivity: (id: number) => void;
  openSettings: () => void
}) {
  const [history, setHistory] = useState<Vo2Estimate[]>()
  const [error, setError] = useState('')
  const [period, setPeriod] = useState(12)
  const [selection, setSelection] = useState<number>()
  const [visible, setVisible] = useState(6)

  useEffect(() => {
    let active = true
    setError('')
    api<Vo2Estimate[]>(`/vo2-max?example=${example}`)
      .then(estimates => { if (active) setHistory(estimates) })
      .catch(error => { if (active) setError(error.message) })
    return () => { active = false }
  }, [example, revision])

  if (error) return <Notice message={error} error />
  const latest = history?.[history.length - 1]
  if (!latest || !history) return <section className="card detail-card">
    <Empty icon={<Wind size={22} />} title={history ? 'Aún no hay estimaciones de VO₂ máx.' : 'Cargando estimaciones…'}
      note={history ? (garmin
        ? 'Usa Revisar histórico en la configuración de Garmin para recuperar las estimaciones asociadas a tus carreras.'
        : 'Conecta Garmin para importar las estimaciones que tu dispositivo asocia a las carreras.') : undefined}
      action={history && <button className="btn primary" onClick={openSettings}><Cloud size={15} /> Abrir configuración de Garmin</button>} />
  </section>

  const cutoff = period ? firstMonth(latest.started, period) : ''
  const estimates = history.filter(estimate => estimate.started >= cutoff)
  const first = estimates[0]
  const average = estimates.reduce((total, estimate) => total + estimate.vo2_max, 0) / estimates.length
  const selected = estimates.find(estimate => estimate.id === selection) || latest
  const surface = surfaces.find(item => item.key === selected.surface)?.name
  const source = example ? 'Estimaciones de ejemplo' : 'Estimaciones de Garmin'

  return <div className="vo2-page">
    <div className="vo2-summary">
      <section className="card vo2-metric vo2-metric-latest">
        <div><h2>Última estimación</h2><Wind size={18} strokeWidth={1.7} /></div>
        <strong>{formatVo2(latest.vo2_max)} <small>{vo2Unit}</small></strong>
        <p>{dateLabel(latest.started)}</p>
      </section>
      <section className="card vo2-metric">
        <div><h2>Cambio del periodo</h2></div>
        <strong>{estimates.length > 1 ? deltaLabel(latest.vo2_max - first.vo2_max) : '—'} <small>{vo2Unit}</small></strong>
        <p>{estimates.length > 1 ? 'Entre la primera y la última estimación' : 'Una estimación en el periodo'}</p>
      </section>
      <section className="card vo2-metric">
        <div><h2>Media del periodo</h2></div>
        <strong>{formatVo2(average)} <small>{vo2Unit}</small></strong>
        <p>{num(estimates.length)} {estimates.length === 1 ? 'estimación registrada' : 'estimaciones registradas'}</p>
      </section>
    </div>
    <div className="vo2-layout">
      <section className="card detail-card vo2-series">
        <div className="panel-heading vo2-heading">
          <div><h2>Evolución del VO₂ máx.</h2><p>{dateLabel(first.started)}{first.id !== latest.id && ` – ${dateLabel(latest.started)}`}</p></div>
          <div className="segments vo2-periods" role="group" aria-label="Periodo del VO₂ máx.">
            {periods.map(item => <button key={item.months} type="button" className={period === item.months ? 'selected' : ''}
              aria-pressed={period === item.months} onClick={() => { setPeriod(item.months); setSelection(undefined); setVisible(6) }}>{item.label}</button>)}
          </div>
        </div>
        <div className="chart-legend vo2-legend">
          <span><i className="legend-dot vo2-dot" />{source}</span>
          {estimates.length > 1 && <span><i className="legend-line" />Media del periodo</span>}
          <span className="vo2-unit">{vo2Unit}</span>
        </div>
        <Suspense fallback={<div className="vo2-chart" />}>
          <Vo2Chart estimates={estimates} selectedId={selected.id} average={average} dark={dark} select={setSelection} />
        </Suspense>
      </section>
      <div className="vo2-side">
        <section className="card detail-card vo2-detail" aria-live="polite">
          <div className="panel-heading"><div><h2>Detalle de la estimación</h2><p>{dateLabel(selected.started)}</p></div>
            <span className="vo2-sample-icon"><Wind size={18} strokeWidth={1.7} /></span></div>
          <strong>{formatVo2(selected.vo2_max)} <small>{vo2Unit}</small></strong>
          <dl><div><dt>Actividad</dt><dd>{selected.name}</dd></div><div><dt>Superficie</dt><dd>{surface}</dd></div></dl>
          <button type="button" className="text-button" onClick={() => openActivity(selected.id)}>Ver actividad <ArrowUpRight size={14} /></button>
        </section>
        <aside className="card detail-card vo2-method">
          <div className="panel-heading"><h2><Info size={15} /> Qué mide</h2></div>
          <p>El VO₂ máx. expresa el volumen máximo de oxígeno que el cuerpo puede utilizar por minuto y por kilo de masa corporal.</p>
          <p>{example ? 'Los valores de esta vista son ficticios.' : 'Cada punto es una estimación que Garmin registró en una actividad de carrera.'}</p>
        </aside>
      </div>
    </div>
    <section className="card detail-card vo2-history">
      <div className="panel-heading"><div><h2>Historial de estimaciones</h2>
        <p>{num(estimates.length)} {estimates.length === 1 ? 'registro' : 'registros'} en el periodo</p></div></div>
      <div className="table-scroll"><table>
        <thead><tr><th scope="col">Fecha</th><th scope="col">Actividad</th><th scope="col">VO₂ máx. <small>{vo2Unit}</small></th></tr></thead>
        <tbody>{estimates.slice(-visible).reverse().map(estimate => <tr key={estimate.id} className={estimate.id === selected.id ? 'selected' : ''}>
          <td>{dateLabel(estimate.started)}</td>
          <td><button className="text-button" type="button" onClick={() => setSelection(estimate.id)}
            aria-pressed={estimate.id === selected.id}>{estimate.name}</button></td>
          <td>{formatVo2(estimate.vo2_max)}</td>
        </tr>)}</tbody>
      </table></div>
      {visible < estimates.length && <button className="text-button vo2-more" type="button" onClick={() => setVisible(visible + 12)}>
        Mostrar más estimaciones</button>}
    </section>
  </div>
}
