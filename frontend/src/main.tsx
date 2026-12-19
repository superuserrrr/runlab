import { useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Activity, ArrowDownToLine, ArrowRight, Award, CalendarDays, Check, ChevronRight, Circle, Cloud,
  Footprints, GitCompareArrows, LayoutDashboard, LogOut, Menu, Moon, Settings, SlidersHorizontal, Sun, Trophy, Wind, X,
} from 'lucide-react'
import { AccessGate } from './Access'
import { Empty, Evolution, GoalPanel, MetricCards, Notice, PageHeading, PeriodToolbar, Recent, Terrain, Widget } from './Dashboard'
import { AnnualSummary } from './AnnualSummary'
import { Records } from './Records'
import { Vo2Max } from './Vo2Max'
import { Races } from './Races'
import { CalendarView, GoalEditor, History, RunDetail, SettingsView } from './Views'
import { api, query, type Comparison, type Filters, type Metric, type Overview, type Panel, type ServerStatus, type View } from './types'
import './styles.css'

const PAGES = {
  desk: { title: 'Escritorio', subtitle: 'Tu historia, kilómetro a kilómetro.', icon: LayoutDashboard },
  compare: { title: 'Comparativas', subtitle: '', icon: GitCompareArrows },
  vo2: { title: 'VO₂ máx.', subtitle: 'Evolución de tu capacidad aeróbica al correr.', icon: Wind },
  activities: { title: 'Actividades', subtitle: 'Todas tus carreras, en un solo lugar.', icon: Footprints },
  calendar: { title: 'Calendario', subtitle: '', icon: CalendarDays },
  races: { title: 'Competiciones', subtitle: 'Sigue tus resultados edición tras edición.', icon: Trophy },
  records: { title: 'Récords', subtitle: 'Tus mejores marcas por distancia.', icon: Award },
  settings: { title: 'Configuración', subtitle: 'Administra tu historial de carrera.', icon: Settings },
}
const NAV: { label: string; links: View[] }[] = [
  { label: 'Análisis', links: ['desk', 'compare', 'vo2', 'activities', 'calendar'] },
  { label: 'Marcas', links: ['races', 'records'] },
]
const DEFAULT_ORDER: Panel[] = ['evolution', 'goal', 'annual', 'recent', 'terrain']
const DEFAULT_SIZES: Record<Panel, number> = { evolution: 8, goal: 4, annual: 12, recent: 8, terrain: 4 }

function readLocal<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem('runlab-' + key)
    return value == null ? fallback : JSON.parse(value)
  } catch {
    return fallback
  }
}

function persist(key: string, value: unknown) {
  localStorage.setItem('runlab-' + key, JSON.stringify(value))
}

function getView(): View {
  const view = window.location.hash.slice(1)
  return Object.hasOwn(PAGES, view) ? view as View : 'desk'
}

function initialFilters(today: string): Filters {
  const year = Number(today.slice(0, 4))
  return { mode: 'year', year, versus: year - 1, anchor: today,
    start: `${year}-01-01`, end: today, compare_start: '', compare_end: '', surface: '', tag: '' }
}

function App({ logout }: { logout?: () => void }) {
  const [view, setView] = useState<View>(getView)
  const [dark, setDark] = useState(() => readLocal('dark', window.matchMedia('(prefers-color-scheme: dark)').matches))
  const [menu, setMenu] = useState(false)
  const [example, setExample] = useState<boolean | null>(null)
  const [status, setStatus] = useState<ServerStatus>()
  const [data, setData] = useState<Overview | null>(null)
  const [comparison, setComparison] = useState<Comparison | null>(null)
  const [filters, setFilters] = useState<Filters>()
  const [metric, setMetric] = useState<Metric>('km')
  const [revision, setRevision] = useState(0)
  const [loadError, setLoadError] = useState('')
  const [compareError, setCompareError] = useState('')
  const [editing, setEditing] = useState(false)
  const [order, setOrder] = useState(() => {
    const saved = readLocal('order', DEFAULT_ORDER)
    if (!Array.isArray(saved)) return DEFAULT_ORDER
    const valid = [...new Set(saved.filter(id => DEFAULT_ORDER.includes(id)))]
    if (valid.length === DEFAULT_ORDER.length - 1 && !valid.includes('annual')) {
      valid.splice(valid.indexOf('goal') + 1, 0, 'annual')
    }
    return valid.length === DEFAULT_ORDER.length ? valid : DEFAULT_ORDER
  })
  const [sizes, setSizes] = useState(() => ({ ...DEFAULT_SIZES, ...readLocal('sizes', DEFAULT_SIZES) }))
  const [goal, setGoal] = useState(false)
  const [demoGoals, setDemoGoals] = useState<Record<number, number>>({})
  const [detail, setDetail] = useState<{ id: number; markRace?: boolean } | null>(null)

  useEffect(() => {
    const update = () => { setView(getView()); setMenu(false); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; persist('dark', dark) }, [dark])
  useEffect(() => { persist('order', order) }, [order])
  useEffect(() => { persist('sizes', sizes) }, [sizes])
  useEffect(() => {
    let active = true
    api<ServerStatus>('/status').then(result => {
      if (!active) return
      setStatus(result)
      setLoadError('')
      if (example === null) {
        const showDemo = readLocal('example', result.preview_demo && result.count === 0)
        setExample(showDemo)
        setFilters(initialFilters(showDemo ? '2025-12-31' : result.today))
      }
    }).catch(error => { if (active) setLoadError(error.message) })
    return () => { active = false }
  }, [revision, example])
  const isAnalysis = view === 'desk' || view === 'compare'
  const filterQuery = isAnalysis && filters && example !== null ? query(filters, example) : null
  const filterYear = filters?.year
  useEffect(() => {
    if (!isAnalysis || !filterYear || example === null) return
    let active = true
    api<Overview>(`/overview?year=${filterYear}&example=${example}&include_records=false`).then(result => {
      if (active) { setData(result); setLoadError('') }
    }).catch(error => { if (active) setLoadError(error.message) })
    return () => { active = false }
  }, [isAnalysis, filterYear, example, revision])
  useEffect(() => {
    if (!filterQuery) return
    let active = true
    setCompareError('')
    api<Comparison>('/comparison?' + filterQuery).then(result => { if (active) setComparison(result) })
      .catch(error => { if (active) { setCompareError(error.message); setComparison(null) } })
    return () => { active = false }
  }, [filterQuery, revision])

  function navigate(next: View) {
    if (getView() !== next) window.location.hash = next === 'desk' ? '' : next
    setView(next)
    setMenu(false)
    setEditing(false)
  }

  function adjust(patch: Partial<Filters>) {
    setFilters(current => current ? { ...current, ...patch } : current)
    if (patch.mode === 'ytd') setMetric('accumulated')
    else if (patch.mode && metric === 'accumulated') setMetric('km')
  }

  function useDataSource(next: boolean) {
    if (!status || example === null || next === example) return
    setData(null)
    setComparison(null)
    setExample(next)
    persist('example', next)
    setFilters(initialFilters(next ? '2025-12-31' : status.today))
    setMetric('km')
  }

  function reorder(from: Panel, to: Panel) {
    setOrder(current => {
      if (!current.includes(from) || !current.includes(to)) return current
      const changed = current.filter(id => id !== from)
      changed.splice(current.indexOf(to), 0, from)
      return changed
    })
  }

  function move(id: Panel, offset: number) {
    const other = order[order.indexOf(id) + offset]
    if (other) reorder(id, other)
  }

  function resize(id: Panel) {
    const alternatives = id === 'evolution' || id === 'recent' ? [8, 12, 6, 4] : [4, 6, 8, 12]
    setSizes(current => ({ ...current, [id]: alternatives[(alternatives.indexOf(current[id]) + 1) % alternatives.length] }))
  }

  const page = PAGES[view]
  const refresh = () => setRevision(value => value + 1)
  const openActivity = (id: number) => setDetail({ id })
  const ready = filters && example !== null && status
  const overview = data && example && demoGoals[data.year] ? { ...data, goal: demoGoals[data.year] } : data
  const annual = filters && example !== null && status
    ? <AnnualSummary filters={filters} set={adjust} example={example} revision={revision} dark={dark} today={example ? '2025-12-31' : status.today} />
    : null
  const panels: Record<Panel, ReactNode> = {
    evolution: <Evolution data={comparison} dark={dark} metric={metric} setMetric={setMetric} mode={filters?.mode || 'year'} />,
    goal: <GoalPanel data={overview} edit={() => setGoal(true)} />,
    annual,
    recent: <Recent data={data} seeAll={() => navigate('activities')} open={openActivity} />,
    terrain: <Terrain data={data} choose={surface => { adjust({ surface }); navigate('compare') }} />,
  }
  const link = (target: View) => {
    const item = PAGES[target]
    return <a key={target} href={target === 'desk' ? '#' : '#' + target} className={`nav-link ${view === target ? 'active' : ''}`}
      aria-current={view === target ? 'page' : undefined}
      onClick={event => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); navigate(target) } }}>
      <item.icon size={18} strokeWidth={1.75} /><span>{item.title}</span>
    </a>
  }
  const displayControls = <>
    {example && <button type="button" className="demo-badge" title="Ir a configuración de demostración" onClick={() => navigate('settings')}>
      <Circle size={6} fill="currentColor" /> Datos de ejemplo</button>}
    <button className="icon-btn theme-toggle" aria-label={dark ? 'Activar modo claro' : 'Activar modo oscuro'}
      title={dark ? 'Modo claro' : 'Modo oscuro'} onClick={() => setDark(!dark)}>
      {dark ? <Sun size={18} /> : <Moon size={18} />}</button>
    {logout && <button className="icon-btn theme-toggle" aria-label="Cerrar sesión" title="Cerrar sesión"
      onClick={logout}><LogOut size={17} /></button>}
  </>
  const desktopControls = <div className="desktop-actions">{displayControls}</div>

  return <div className="app-shell">
    {menu && <button className="mobile-backdrop" onClick={() => setMenu(false)} aria-label="Cerrar navegación" />}
    <aside className={`sidebar${menu ? ' open' : ''}`}>
      <a className="brand" href="#" onClick={event => { event.preventDefault(); navigate('desk') }} aria-label="runlab, escritorio">
        <img src="/runlab.svg" alt="" width="38" height="38" /><span>runlab</span>
      </a>
      <nav aria-label="Navegación principal">
        {NAV.map(group => <div key={group.label} className="nav-group"><h2>{group.label}</h2>{group.links.map(link)}</div>)}
        <div className="nav-group data-group"><h2>Datos</h2>{link('settings')}</div>
      </nav>
      <div className="sidebar-bottom">
        <button className="garmin-card" onClick={() => navigate('settings')}><span className="sync-icon"><Cloud size={18} strokeWidth={1.8} /></span>
          <span><strong>Garmin Connect</strong><small><i className={status?.garmin ? 'status-connected' : ''} />
            {status?.garmin ? 'Clave configurada' : 'Sin configurar'}</small></span><ChevronRight size={14} /></button>
        <div className="local-label"><span className="local-dot" />Espacio privado</div>
      </div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <button className="icon-btn mobile-toggle" aria-label="Abrir navegación" onClick={() => setMenu(true)}><Menu size={21} /></button>
        <div className="top-actions">{displayControls}</div>
      </header>
      <main className="main-content">
        {(view !== 'races' || !ready) && <PageHeading title={page.title} subtitle={page.subtitle} actions={<>
            {view === 'desk' && <button className={`btn${editing ? ' active-btn' : ''}`} onClick={() => setEditing(!editing)}>
              {editing ? <Check size={16} /> : <SlidersHorizontal size={16} />}<span>{editing ? 'Listo' : 'Personalizar'}</span>
            </button>}
            {isAnalysis && <a className="btn export-button" href={filterQuery && comparison ? '/api/export?' + filterQuery : undefined}
              aria-disabled={!comparison}><ArrowDownToLine size={16} /><span>Exportar</span></a>}
            {desktopControls}
        </>} />}
        {loadError && <Notice message={loadError} error />}
        {!filters || example === null || !status ? !loadError && <div className="loading-view"><Activity size={21} /> Cargando RunLab…</div> : <>
          {isAnalysis && <>
            <PeriodToolbar filters={filters} set={adjust} advanced={view === 'compare'} years={data?.years || []} />
            {compareError && <Notice message={compareError} error />}
            {comparison?.week_aligned && <Notice message="El año comparado tiene 52 semanas ISO. Se usa la semana de lunes a domingo más cercana a la misma fecha." />}
            {view === 'desk' && status.count === 0 && !example && <section className="card onboarding">
              <Empty icon={<Footprints size={22} />} title="Tu historial empieza aquí"
                note="Conecta Garmin o importa tus archivos para ver la evolución de tus carreras."
                action={<div className="inline-buttons">
                  <button className="btn primary" onClick={() => navigate('settings')}><Cloud size={16} /> Conectar Garmin</button>
                  <button className="text-button" onClick={() => useDataSource(true)}>Ver demostración <ArrowRight size={14} /></button>
                </div>} />
            </section>}
            <MetricCards data={comparison} select={setMetric} />
            {view === 'desk' ? <>
              {editing && <div className="edit-banner"><span>Arrastra los paneles o usa sus controles para moverlos y cambiar su tamaño.</span>
                <button className="text-button" onClick={() => { setOrder(DEFAULT_ORDER); setSizes(DEFAULT_SIZES) }}>Restablecer</button></div>}
              <div className="widget-grid">{order.map(id => <Widget key={id} id={id} size={sizes[id]} edit={editing}
                move={move} resize={resize} reorder={reorder}>{panels[id]}</Widget>)}</div>
            </> : <div className="stack">
              <section className="card widget widget-annual">{annual}</section>
              <section className="card widget widget-evolution standalone">{panels.evolution}</section>
            </div>}
          </>}
          {view === 'activities' && <History key={String(example)} revision={revision} example={example} open={openActivity} />}
          {view === 'calendar' && <CalendarView key={String(example)} initial={example ? '2025-12-31' : status.today}
            revision={revision} example={example} open={openActivity} />}
          {view === 'races' && <Races key={String(example)} title={page.title} subtitle={page.subtitle} controls={desktopControls}
            example={example} revision={revision} open={openActivity} add={id => setDetail({ id, markRace: true })}
            configure={() => navigate('settings')} distanceTolerance={status.competition_distance_tolerance}
            standardDistances={status.competition_distances ?? []} />}
          {view === 'records' && <Records example={example} revision={revision} dark={dark} lastSync={status.last_sync} open={openActivity} />}
          {view === 'vo2' && <Vo2Max key={String(example)} example={example} revision={revision} dark={dark} garmin={status.garmin}
            openActivity={openActivity} openSettings={() => navigate('settings')} />}
          {view === 'settings' && <SettingsView status={status} example={example} toggleExample={() => useDataSource(!example)} refresh={refresh} goDesk={() => navigate('desk')} activateReal={() => useDataSource(false)} />}
          {goal && <GoalEditor year={filters.year} value={overview?.goal ?? null} example={example} close={() => setGoal(false)} save={async km => {
            if (example) setDemoGoals(current => ({ ...current, [filters.year]: km }))
            else {
              await api('/goals/' + filters.year, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ km }) })
              refresh()
            }
          }} />}
          {detail !== null && <RunDetail key={detail.id} id={detail.id} example={example} dark={dark} markRace={detail.markRace}
            close={() => setDetail(null)} refresh={refresh} />}
        </>}
      </main>
    </div>
    {menu && <button className="icon-btn mobile-close" onClick={() => setMenu(false)} aria-label="Cerrar menú"><X size={20} /></button>}
  </div>
}

const savedDark = readLocal('dark', window.matchMedia('(prefers-color-scheme: dark)').matches)
createRoot(document.getElementById('root')!).render(
  <AccessGate dark={savedDark}>{logout => <App logout={logout} />}</AccessGate>
)
