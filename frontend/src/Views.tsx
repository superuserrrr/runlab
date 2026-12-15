import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  ArrowDownToLine, ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, CircleCheck, Cloud, FileUp, Flag,
  FlaskConical, Footprints, HardDrive, RefreshCw, Search, Trophy, Wind, X,
} from 'lucide-react'
import { Empty, Notice, RunLine } from './Dashboard'
import { api, day, formatVo2, num, pace, surfaces, time, vo2Unit, type Changed, type Run, type ServerStatus, type Surface } from './types'

const LapsChart = lazy(() => import('./Chart').then(module => ({ default: module.LapsChart })))

export function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} className="dialog" onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === event.currentTarget) close() }} aria-label={title}>
    <div className="dialog-inner">
      <div className="dialog-heading"><h2>{title}</h2><button className="icon-btn subtle" title="Cerrar" aria-label="Cerrar" onClick={close}><X size={19} /></button></div>
      {children}
    </div>
  </dialog>
}

export function History({ example, revision, open }: { example: boolean; revision: number; open: (id: number) => void }) {
  const [search, setSearch] = useState('')
  const [surface, setSurface] = useState('')
  const [tag, setTag] = useState('')
  const [page, setPage] = useState(0)
  const [data, setData] = useState<{ runs: Run[]; total: number }>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const params = new URLSearchParams({ example: String(example), offset: String(page * 20), limit: '20' })
    if (search) params.set('q', search)
    if (surface) params.set('surface', surface)
    if (tag) params.set('tag', tag)
    setError('')
    api<{ runs: Run[]; total: number }>('/activities?' + params).then(result => { if (active) setData(result) })
      .catch(error => { if (active) setError(error.message) })
    return () => { active = false }
  }, [example, revision, search, surface, tag, page])
  return <section className="card detail-card">
    <div className="list-toolbar">
      <label className="search-field"><Search size={16} /><input placeholder="Buscar carreras" aria-label="Buscar carreras" value={search}
        onChange={event => { setSearch(event.target.value); setPage(0) }} /></label>
      <select aria-label="Filtrar por superficie" value={surface}
        onChange={event => { setSurface(event.target.value); setPage(0) }}>
        <option value="">Todas las superficies</option>{surfaces.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}
      </select>
      <select aria-label="Filtrar por etiqueta" value={tag}
        onChange={event => { setTag(event.target.value); setPage(0) }}>
        <option value="">Todas las etiquetas</option><option value="race">Cursas</option><option value="barefoot">Barefoot</option>
      </select>
    </div>
    {error ? <Notice message={error} error /> : data?.runs.length ? <>
      {data.runs.map(run => <RunLine key={run.id} run={run} open={open} />)}
      <div className="pagination">
        <span>{num(page * 20 + 1)}–{num(Math.min((page + 1) * 20, data.total))} de {num(data.total)} carreras</span>
        <button className="icon-btn" title="Página anterior" aria-label="Página anterior" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft size={17} /></button>
        <button className="icon-btn" title="Página siguiente" aria-label="Página siguiente" disabled={(page + 1) * 20 >= data.total} onClick={() => setPage(page + 1)}><ChevronRight size={17} /></button>
      </div>
    </> : <Empty icon={<Footprints size={22} />} title={data ? 'No hay carreras con estos filtros' : 'Cargando carreras…'} />}
  </section>
}

function moveMonth(month: string, amount: number) {
  const [year, value] = month.split('-').map(Number)
  const date = new Date(Date.UTC(year, value - 1 + amount, 1))
  return date.toISOString().slice(0, 7)
}

export function CalendarView({ example, initial, revision, open }: {
  example: boolean; initial: string; revision: number; open: (id: number) => void
}) {
  const [month, setMonth] = useState(initial.slice(0, 7))
  const [selected, setSelected] = useState('')
  const [runs, setRuns] = useState<Run[]>([])
  const [error, setError] = useState('')
  const weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
  const first = new Date(month + '-01T12:00:00')
  const offset = (first.getDay() + 6) % 7
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const dateRuns = (date: string) => runs.filter(run => run.started.startsWith(date))
  useEffect(() => {
    let active = true
    setError('')
    api<{ runs: Run[] }>(`/activities?month=${month}&example=${example}&limit=500`)
      .then(result => { if (active) setRuns(result.runs) })
      .catch(error => { if (active) setError(error.message) })
    return () => { active = false }
  }, [month, example, revision])
  return <div className="calendar-layout"><section className="card detail-card">
    <div className="panel-heading calendar-header"><h2>{day(month + '-01', { month: 'long', year: 'numeric' })}</h2>
      <div className="inline-buttons">
        <button className="icon-btn" title="Mes anterior" aria-label="Mes anterior" onClick={() => { setMonth(moveMonth(month, -1)); setSelected('') }}><ChevronLeft size={18} /></button>
        <button className="icon-btn" title="Mes siguiente" aria-label="Mes siguiente" onClick={() => { setMonth(moveMonth(month, 1)); setSelected('') }}><ChevronRight size={18} /></button>
      </div>
    </div>
    {error && <Notice message={error} error />}
    <div className="calendar-grid">
      {weekdays.map(name => <span className="calendar-weekday" key={name}>{name}</span>)}
      {Array.from({ length: offset }, (_, i) => <span key={`space${i}`} />)}
      {Array.from({ length: days }, (_, i) => {
        const date = `${month}-${String(i + 1).padStart(2, '0')}`
        const list = dateRuns(date)
        return <button key={date} aria-pressed={selected === date} className={list.length ? 'has-run' : ''}
          onClick={() => setSelected(date)} aria-label={`${day(date)} · ${list.length} carreras`}>
          <strong>{i + 1}</strong>{list.length > 0 && <span>{num(list.reduce((sum, item) => sum + item.distance / 1000, 0), 1)} km</span>}
        </button>
      })}
    </div>
  </section><section className="card detail-card">
    <div className="panel-heading"><h2>{selected ? day(selected, { day: 'numeric', month: 'long' }) : 'Carreras del mes'}</h2><CalendarDays size={17} /></div>
    {(selected ? dateRuns(selected) : runs).map(run => <RunLine key={run.id} run={run} open={open} />)}
    {!(selected ? dateRuns(selected) : runs).length && <Empty title="Sin carreras registradas" />}
  </section></div>
}

export function Races({ example, revision, open }: { example: boolean; revision: number; open: (id: number) => void }) {
  const [runs, setRuns] = useState<Run[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const load = async () => {
      const first = await api<{ runs: Run[]; total: number }>(`/activities?tag=race&example=${example}&limit=500`)
      const pages = [first.runs]
      for (let offset = 500; active && offset < first.total; offset += 500) {
        pages.push((await api<{ runs: Run[] }>(`/activities?tag=race&example=${example}&limit=500&offset=${offset}`)).runs)
      }
      if (active) setRuns(pages.flat())
    }
    load().catch(error => { if (active) setError(error.message) })
    return () => { active = false }
  }, [example, revision])
  const competitions = new Map<string, { title: string; runs: Run[] }>()
  for (const run of runs) {
    const title = run.competition || run.name
    const key = title.toLocaleLowerCase('es')
    const entry = competitions.get(key) || { title, runs: [] }
    entry.runs.push(run)
    competitions.set(key, entry)
  }
  return <div className="stack">
    {error && <Notice message={error} error />}
    {!runs.length && !error && <section className="card detail-card"><Empty icon={<Trophy size={22} />} title="Sin competiciones"
      note="Marca una actividad como cursa y usa el mismo nombre de competición en sus distintas ediciones." /></section>}
    {[...competitions.values()].map(item => <section key={item.title} className="card detail-card">
      <div className="panel-heading"><div><h2>{item.title}</h2><p>{item.runs.length} {item.runs.length === 1 ? 'edición' : 'ediciones'}</p></div><Trophy size={17} /></div>
      <div className="table-scroll"><table><thead><tr><th>Fecha</th><th>Distancia</th><th>Tiempo</th><th>Ritmo</th><th>Variación</th></tr></thead>
        <tbody>{item.runs.map((run, i) => {
          const previous = item.runs[i + 1]
          const comparable = previous && Math.abs(run.distance - previous.distance) <= previous.distance * 0.02
          return <tr key={run.id}><td><button className="text-button" onClick={() => open(run.id)}>
            {day(run.started, { day: 'numeric', month: 'short', year: 'numeric' })}</button></td>
            <td>{num(run.distance / 1000, 2)} km</td><td>{time(run.seconds)}</td>
            <td>{pace(run.distance ? run.seconds * 1000 / run.distance : null)} min/km</td>
            <td>{comparable ? `${run.seconds >= previous.seconds ? '+' : '−'}${time(Math.abs(run.seconds - previous.seconds))}` : '—'}</td></tr>
        })}</tbody></table></div>
    </section>)}
  </div>
}

export function RunDetail({ id, example, dark, close, refresh }: {
  id: number; example: boolean; dark: boolean; close: () => void; refresh: () => void
}) {
  const [run, setRun] = useState<Run>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    api<Run>(`/activities/${id}?example=${example}`).then(result => { if (active) setRun(result) })
      .catch(error => { if (active) setError(error.message) })
    return () => { active = false }
  }, [id, example])
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!run) return
    setBusy(true)
    setError('')
    try {
      await api<Run>(`/activities/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ surface: run.surface, race: run.race, barefoot: run.barefoot, competition: run.competition }) })
      refresh()
      close()
    } catch (error) {
      setError((error as Error).message)
    } finally { setBusy(false) }
  }
  async function getLaps() {
    setBusy(true)
    setError('')
    try {
      setRun(await api<Run>(`/activities/${id}/laps`, { method: 'POST' }))
    } catch (error) {
      setError((error as Error).message)
    } finally { setBusy(false) }
  }
  return <Dialog title={run?.name || 'Actividad'} close={close}>
    {error && <Notice message={error} error />}
    {run ? <>
      <p className="dialog-date">{day(run.started, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
      <div className="run-facts">
        <div><small>Distancia</small><strong>{num(run.distance / 1000, 2)} km</strong></div>
        <div><small>Tiempo</small><strong>{time(run.seconds)}</strong></div>
        <div><small>Ritmo</small><strong>{pace(run.distance ? run.seconds * 1000 / run.distance : null)} min/km</strong></div>
        <div><small>Desnivel</small><strong>{run.elevation == null ? '—' : `${num(run.elevation)} m`}</strong></div>
      </div>
      {run.vo2_max != null && <div className="run-vo2">
        <Wind size={16} /><span>VO₂ máx. estimado</span><strong>{formatVo2(run.vo2_max)} <small>{vo2Unit}</small></strong>
      </div>}
      {run.laps.length > 0 ? <><h3>Parciales</h3><Suspense fallback={<div className="laps-chart" />}><LapsChart run={run} dark={dark} /></Suspense>
        <details><summary>Ver tiempos y distancias</summary><div className="table-scroll"><table><thead><tr><th>Parcial</th><th>Distancia</th><th>Tiempo</th><th>Ritmo</th></tr></thead>
          <tbody>{run.laps.map((lap, i) => <tr key={i}><td>{i + 1}</td><td>{num(lap.distance / 1000, 2)} km</td><td>{time(lap.seconds)}</td>
            <td>{pace(lap.distance ? lap.seconds * 1000 / lap.distance : null)} min/km</td></tr>)}</tbody></table></div></details></> :
        <div className="laps-empty"><span>Sin parciales disponibles</span>{!example && <button className="btn small" disabled={busy}
          onClick={getLaps}><ArrowDownToLine size={14} /> Obtener de Garmin</button>}</div>}
      {!example && <form className="stack form-section" onSubmit={save}>
        <label>Superficie<select value={run.surface} onChange={event => setRun({ ...run, surface: event.target.value as Surface })}>
          {surfaces.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}</select></label>
        <div className="inline-buttons">
          <label className="check"><input type="checkbox" checked={run.race} onChange={event => setRun({ ...run, race: event.target.checked })} /> Cursa</label>
          <label className="check"><input type="checkbox" checked={run.barefoot} onChange={event => setRun({ ...run, barefoot: event.target.checked })} /> Barefoot</label>
        </div>
        {run.race && <label>Nombre de la competición<input value={run.competition} maxLength={120}
          onChange={event => setRun({ ...run, competition: event.target.value })} placeholder="Mismo nombre para todas las ediciones" /></label>}
        <button className="btn primary form-save" disabled={busy} type="submit">Guardar cambios</button>
      </form>}
    </> : !error && <p>Cargando actividad…</p>}
  </Dialog>
}

export function GoalEditor({ year, value, close, save, example }: {
  year: number; value: number | null; close: () => void; save: (km: number) => Promise<void>; example: boolean
}) {
  const [km, setKm] = useState(value ? String(value) : '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try { await save(Number(km)); close() }
    catch (error) { setError((error as Error).message) }
    finally { setBusy(false) }
  }
  return <Dialog title={`Objetivo de ${year}`} close={close}>
    <form className="stack" onSubmit={submit}>
      {example && <p className="muted">Estás ajustando el objetivo de la demostración.</p>}
      <label>Distancia anual (km)<input required type="number" min="0.1" max="100000" step="0.1" value={km}
        onChange={event => setKm(event.target.value)} placeholder="1500" autoFocus /></label>
      {error && <Notice message={error} error />}
      <button className="btn primary form-save" disabled={busy} type="submit"><Flag size={16} /> Guardar objetivo</button>
    </form>
  </Dialog>
}

type SyncJob =
  | { state: 'idle' | 'running' }
  | { state: 'done'; result: Changed }
  | { state: 'error'; error: string }

async function waitForSync() {
  let job = await api<SyncJob>('/sync')
  while (job.state === 'running') {
    await new Promise(resolve => setTimeout(resolve, 1200))
    job = await api<SyncJob>('/sync')
  }
  if (job.state === 'error') throw new Error(job.error)
  if (job.state !== 'done') throw new Error('La sincronización se ha interrumpido. Puedes volver a iniciarla.')
  return job.result
}

export function SettingsView({ status, example, toggleExample, refresh, goDesk, activateReal }: {
  status: ServerStatus; example: boolean; toggleExample: () => void; refresh: () => void; goDesk: () => void; activateReal: () => void
}) {
  const upload = useRef<HTMLInputElement>(null)
  const [connect, setConnect] = useState(false)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState<{ text: string; error: boolean }>()
  const dateTime = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' })
  const checkedAt = status.garmin_verified && dateTime.format(new Date(status.garmin_verified))
  const syncedAt = status.last_sync && dateTime.format(new Date(status.last_sync))
  async function mutate(kind: 'sync' | 'import', files?: FileList, full = false) {
    if (kind === 'import' && !files?.length) return
    setBusy(kind)
    setNotice(undefined)
    try {
      const payload = new FormData()
      if (files) for (const file of files) payload.append('files', file)
      let result: Changed
      if (kind === 'import') result = await api<Changed>('/import', { method: 'POST', body: payload })
      else {
        await api<SyncJob>(`/sync?full=${full}`, { method: 'POST' })
        result = await waitForSync()
      }
      if (example && result.added > 0) activateReal()
      setNotice({ text: `${result.added} nuevas · ${result.updated} actualizadas · ${result.unchanged} sin cambios · ${result.skipped} omitidas`, error: false })
      refresh()
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true })
    } finally {
      setBusy('')
      if (upload.current) upload.current.value = ''
    }
  }
  async function linkGarmin(event: FormEvent) {
    event.preventDefault()
    setBusy('connect')
    setNotice(undefined)
    try {
      await api('/garmin/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: key.trim() }) })
      setKey('')
      setConnect(false)
      refresh()
      await mutate('sync')
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true })
      setBusy('')
    }
  }
  async function checkGarmin() {
    setBusy('check')
    setNotice(undefined)
    try {
      await api('/garmin/check', { method: 'POST' })
      setNotice({ text: 'Conexión comprobada. RunLab tiene acceso a las carreras de Garmin Connect.', error: false })
      refresh()
    } catch (error) {
      setNotice({ text: (error as Error).message, error: true })
    } finally { setBusy('') }
  }
  return <div className="stack settings">
    {notice && <Notice message={notice.text} error={notice.error} />}
    <section className="card detail-card setting-row garmin-setting"><span className="icon-box peach"><Cloud size={19} /></span>
      <div><h2>Garmin Connect</h2>
        <p>{status.garmin ? 'Importación directa de tus actividades de carrera.' : status.garmin_managed
          ? 'Comprueba la clave de Garmin en la configuración del servidor.'
          : 'Conecta tu cuenta con una clave personal para importar tu historial de carrera.'}</p>
        {status.garmin && <dl className="garmin-status">
          <div><dt>Acceso comprobado</dt><dd>{checkedAt || 'Pendiente de comprobación'}</dd></div>
          <div><dt>Última sincronización</dt><dd>{syncedAt || 'Pendiente de la primera importación'}</dd></div>
        </dl>}
        {status.garmin && <div className="garmin-links">
          {!status.garmin_managed && <button className="text-button" disabled={Boolean(busy)} onClick={() => setConnect(true)}>Actualizar clave</button>}
          {status.last_sync && <button className="text-button" disabled={Boolean(busy)}
            onClick={() => mutate('sync', undefined, true)}>Revisar histórico</button>}
        </div>}
      </div>
      <div className="inline-buttons">{status.garmin ? <>
        <button className="btn" disabled={Boolean(busy)} onClick={checkGarmin}><CircleCheck size={15} />
          {busy === 'check' ? 'Comprobando…' : 'Comprobar conexión'}</button>
        <button className="btn primary" disabled={Boolean(busy)} onClick={() => mutate('sync')}>
          <RefreshCw size={15} className={busy === 'sync' ? 'spinning' : undefined} /> {busy === 'sync' ? 'Sincronizando…' : 'Sincronizar'}</button>
      </> : !status.garmin_managed && <button className="btn primary" disabled={Boolean(busy)}
        onClick={() => setConnect(true)}><Cloud size={16} /> Conectar Garmin</button>}</div>
    </section>
    {connect && <Dialog title="Conectar Garmin" close={() => { if (!busy) { setConnect(false); setKey(''); setNotice(undefined) } }}>
      <form className="stack" onSubmit={linkGarmin}>
        <p className="muted">Crea una clave personal en Garmin Connect y pégala aquí. RunLab comprueba el acceso, guarda la clave en este servidor e importa tus carreras.</p>
        <a className="text-button form-link" href="https://connect.garmin.com/app/settings/personalApiToken"
          target="_blank" rel="noreferrer">Abrir Garmin Connect <ArrowUpRight size={14} /></a>
        <label>Clave personal de Garmin<input required type="password" autoComplete="off" maxLength={4096}
          value={key} onChange={event => setKey(event.target.value)} /></label>
        {notice?.error && <Notice message={notice.text} error />}
        <button type="submit" className="btn primary form-save" disabled={Boolean(busy)}><Cloud size={16} />
          {busy === 'connect' ? 'Verificando…' : status.garmin ? 'Actualizar y sincronizar' : 'Conectar e importar'}</button>
      </form>
    </Dialog>}
    <section className="card detail-card setting-row"><span className="icon-box green"><FileUp size={19} /></span>
      <div><h2>Importar archivos</h2><p>CSV de Garmin Connect en kilómetros, FIT, TCX y ZIP con estos formatos. Puedes repetir una importación para incorporar carreras nuevas.</p>
        <small>{num(status.count)} carreras guardadas</small></div>
      <input ref={upload} type="file" multiple hidden accept=".csv,.fit,.tcx,.zip" onChange={event => event.target.files && mutate('import', event.target.files)} />
      <button className="btn" disabled={Boolean(busy)} onClick={() => upload.current?.click()}><FileUp size={15} />
        {busy === 'import' ? 'Importando…' : 'Elegir archivos'}</button>
    </section>
    <section className="card detail-card setting-row"><span className="icon-box blue"><HardDrive size={19} /></span>
      <div><h2>Copia de seguridad</h2><p>Descarga una copia SQLite de tus carreras, etiquetas y objetivos.</p></div>
      <a className="btn" href="/api/backup"><ArrowDownToLine size={15} /> Descargar copia</a>
    </section>
    <section className="card detail-card setting-row"><span className="icon-box violet"><FlaskConical size={19} /></span>
      <div><h2>Demostración</h2><p>{example ? 'Estás viendo carreras ficticias.' : 'Explora el escritorio con carreras ficticias.'}</p></div>
      <button className="btn" onClick={() => { toggleExample(); goDesk() }}>{example ? 'Volver a mis datos' : 'Ver demostración'}</button>
    </section>
  </div>
}
