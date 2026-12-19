import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  ArrowDownRight, ArrowDownToLine, ArrowUpRight, Award, ChevronDown, ChevronLeft, ChevronRight,
  List, PanelsTopLeft, Plus, Search, Trophy,
} from 'lucide-react'
import { Empty, Notice, PageHeading, RunLine } from './Dashboard'
import { api, day, num, pace, surfaces, time, type CompetitionDistance, type RecordEntry, type RecordProgression, type Run, type Surface } from './types'
import { Dialog } from './Views'

const dateStyle: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' }
const surfaceOptions = [{ key: '' as const, name: 'Todas' }, ...surfaces]
const distanceOptions = [
  { key: 'hasta-5', name: 'Hasta 5 km', matches: (meters: number) => meters <= 5000 },
  { key: 'entre-5-y-10', name: '5–10 km', matches: (meters: number) => meters > 5000 && meters < 10000 },
  { key: 'de-10-a-21', name: '10–21,1 km', matches: (meters: number) => meters >= 10000 && meters <= 21100 },
  { key: 'mas-de-21', name: 'Más de 21,1 km', matches: (meters: number) => meters > 21100 },
]
const columns = ['Carrera', 'Fecha', 'Distancia', 'Tiempo', 'Ritmo', 'Variación', 'Logro']
const surfaceName = (run: Run) => surfaces.find(option => option.key === run.surface)?.name ?? run.surface
const runPace = (run: Run) => run.seconds * 1000 / run.distance
const formatPace = (seconds: number | null) => seconds === null ? '—' : `${pace(seconds)} min/km`

function competition(run: Run) {
  if (run.competition) return run.competition
  const suffix = run.name.match(/(?:[\s·,–—-]+(\d{4})|\s*\((\d{4})\))\s*$/)
  const year = suffix?.[1] ?? suffix?.[2]
  if (suffix && year === run.started.slice(0, 4)) return run.name.slice(0, suffix.index).trim() || run.name
  return run.name
}

const competitionKey = (run: Run) => competition(run).normalize('NFC').replace(/\s+/g, ' ').toLocaleLowerCase('es')
const searchText = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es')

interface Edition {
  run: Run
  records: RecordEntry[]
  variation: { label: string; percent?: string; direction?: 'faster' | 'slower'; note?: string }
}

function makeEditions(runs: Run[], records: RecordEntry[], tolerance: number): Edition[] {
  const previous = new Map<string, Run>()
  const chronological = [...runs].sort((a, b) => a.started.localeCompare(b.started) || a.id - b.id)
  return chronological.map<Edition>(run => {
    const key = competitionKey(run)
    const reference = previous.get(key)
    previous.set(key, run)
    const marks = records.filter(mark => mark.id === run.id)
    if (!reference) return { run, records: marks, variation: { label: 'Debut', note: 'Primera edición registrada' } }
    const note = `Respecto al ${day(reference.started, dateStyle)}`
    if (Math.abs(run.distance - reference.distance) > reference.distance * tolerance) {
      return { run, records: marks, variation: { label: 'Distancia distinta', note } }
    }
    const baseline = runPace(reference)
    const difference = runPace(run) - baseline
    const elapsed = run.seconds - reference.seconds
    const comparison = `${note} · Diferencia de tiempo ${elapsed < 0 ? '−' : '+'}${time(Math.abs(elapsed))}`
    if (Math.round(Math.abs(difference)) === 0) {
      return { run, records: marks, variation: { label: 'Sin cambio', note: comparison } }
    }
    const direction = difference < 0 ? 'faster' : 'slower'
    const sign = difference < 0 ? '−' : '+'
    return { run, records: marks, variation: {
      label: `${sign}${time(Math.abs(difference))} min/km`, percent: `${sign}${num(100 * Math.abs(difference) / baseline, 1)} %`,
      direction, note: comparison,
    } }
  }).reverse()
}

function exportEditions(editions: Edition[], example: boolean) {
  const textCell = (value: string) => /^[\s]*[=+\-@]|^[\t\r\n]/.test(value) ? `'${value}` : value
  const rows = [['Carrera', 'Competición', 'Superficie', ...columns.slice(1)], ...editions.map(({ run, records, variation }) => [
    textCell(run.name), textCell(competition(run)), surfaceName(run), run.started.slice(0, 10),
    `${num(run.distance / 1000, 2)} km`, time(run.seconds), formatPace(runPace(run)),
    variation.label, records.map(mark => `Récord ${mark.label}`).join(', '),
  ])]
  const csv = rows.map(row => row.map(cell => `"${cell.replaceAll('"', '""')}"`).join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `runlab-competiciones${example ? '-ejemplo' : ''}.csv`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function RacePicker({ close, select, configure }: { close: () => void; select: (id: number) => void; configure: () => void }) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [result, setResult] = useState<{ url: string; runs?: Run[]; total?: number; error?: string }>()
  const perPage = 10
  const params = new URLSearchParams({ race: 'false', q: search.trim(), offset: String(page * perPage), limit: String(perPage) })
  const url = '/activities?' + params
  useEffect(() => {
    const controller = new AbortController()
    api<{ runs: Run[]; total: number }>(url, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ url, ...data })
    }).catch(error => { if (!controller.signal.aborted) setResult({ url, error: error.message }) })
    return () => controller.abort()
  }, [url])
  const current = result?.url === url ? result : null
  const runs = current?.runs || []
  const pages = Math.ceil((current?.total ?? 0) / perPage)

  return <Dialog title="Añadir carrera" close={close}>
    <label className="search-field race-search"><Search size={16} /><input type="search" value={search} maxLength={100}
      aria-label="Buscar una actividad" placeholder="Buscar una actividad" onChange={event => { setSearch(event.target.value); setPage(0) }} /></label>
    {!current && <p className="race-loading" role="status">Buscando actividades…</p>}
    {current?.error && <Notice message={current.error} error />}
    {current?.runs && !runs.length && <Empty icon={<Search size={20} />}
      title={search.trim() ? 'Sin resultados' : 'Sin actividades por clasificar'}
      action={!search.trim() && <button className="text-button" onClick={configure}>Ir a importación <ArrowUpRight size={13} /></button>} />}
    {runs.map(run => <RunLine key={run.id} run={run} open={select} />)}
    {pages > 1 && <div className="pagination">
      <button className="icon-btn" type="button" aria-label="Página anterior" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft size={16} /></button>
      <span>{page + 1} de {pages}</span>
      <button className="icon-btn" type="button" aria-label="Página siguiente" disabled={page + 1 === pages} onClick={() => setPage(page + 1)}><ChevronRight size={16} /></button>
    </div>}
  </Dialog>
}

function RaceRow({ edition, open }: { edition: Edition; open: (id: number) => void }) {
  const { run, records, variation } = edition
  const Icon = variation.direction === 'faster' ? ArrowDownRight : ArrowUpRight
  return <tr className="race-row" role="row">
    <th className="race-name" scope="row" role="rowheader">
      <button type="button" className="race-name-button" onClick={() => open(run.id)}>{run.name}</button>
      <div className="race-tags"><span>{surfaceName(run)}</span>{run.barefoot && <span>Barefoot</span>}</div>
    </th>
    <td className="race-date" role="cell"><time dateTime={run.started}>{day(run.started, dateStyle)}</time></td>
    <td className="race-measure" role="cell" data-label="Distancia">{num(run.distance / 1000, 2)} <small>km</small></td>
    <td className="race-measure" role="cell" data-label="Tiempo">{time(run.seconds)}</td>
    <td className="race-measure" role="cell" data-label="Ritmo">{pace(runPace(run))} <small>min/km</small></td>
    <td className="race-variation" role="cell" data-label="Variación">
      <span className={`race-change ${variation.direction ?? ''}`} title={variation.note}>
        {variation.direction && <Icon size={14} aria-hidden="true" />}{variation.label}
        {variation.percent && <small>{variation.percent}</small>}
      </span>
    </td>
    <td className={`race-achievements${records.length ? '' : ' race-no-achievement'}`} role="cell">
      {records.length ? records.map(mark => <span className="race-achievement" key={mark.distance} title={mark.method}>
        <Award size={13} aria-hidden="true" /> Récord {mark.label}</span>) : '—'}
    </td>
  </tr>
}

export function Races({ title, subtitle, controls, example, revision, open, add, configure, distanceTolerance, standardDistances }: {
  title: string; subtitle: string; controls: ReactNode; example: boolean; revision: number; open: (id: number) => void;
  add: (id: number) => void; configure: () => void; distanceTolerance: number; standardDistances: CompetitionDistance[]
}) {
  const [runs, setRuns] = useState<Run[]>()
  const [records, setRecords] = useState<RecordEntry[]>([])
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [surface, setSurface] = useState<Surface | ''>('')
  const [year, setYear] = useState('')
  const [distance, setDistance] = useState('')
  const [grouped, setGrouped] = useState(true)
  const [picking, setPicking] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const request = { signal: controller.signal }
    const load = async () => {
      const path = `/activities?tag=race&example=${example}&limit=500`
      const first = await api<{ runs: Run[]; total: number }>(path, request)
      const pages = [first.runs]
      for (let offset = 500; offset < first.total; offset += 500) {
        pages.push((await api<{ runs: Run[] }>(`${path}&offset=${offset}`, request)).runs)
      }
      if (!controller.signal.aborted) { setRuns(pages.flat()); setError('') }
    }
    load().catch(error => { if (!controller.signal.aborted) setError(error.message) })
    api<RecordProgression[]>(`/records?example=${example}`, request)
      .then(items => { if (!controller.signal.aborted) setRecords(items.map(item => item.best)) })
      .catch(() => { if (!controller.signal.aborted) setRecords([]) })
    return () => controller.abort()
  }, [example, revision])

  const editions = useMemo(() => makeEditions(runs ?? [], records, distanceTolerance), [runs, records, distanceTolerance])
  const years = [...new Set(editions.map(({ run }) => run.started.slice(0, 4)))]
  const currentYear = years.includes(year) ? year : ''
  const distanceFilter = distanceOptions.find(option => option.key === distance)
  const standardDistance = standardDistances.find(option => String(option.meters) === distance)
  const searchTerms = searchText(search.trim()).split(/\s+/).filter(Boolean)
  const visible = editions.filter(({ run }) => {
    if ((surface && run.surface !== surface) || (currentYear && !run.started.startsWith(currentYear))) return false
    if (distanceFilter && !distanceFilter.matches(run.distance)) return false
    if (standardDistance && (run.distance < standardDistance.minimum || run.distance > standardDistance.maximum)) return false
    if (!searchTerms.length) return true
    const names = searchText(`${run.name} ${competition(run)}`)
    return searchTerms.every(term => names.includes(term))
  })
  const groups = new Map<string, { title: string; editions: Edition[] }>()
  if (grouped) for (const edition of visible) {
    const key = competitionKey(edition.run)
    const group = groups.get(key) ?? { title: competition(edition.run), editions: [] }
    group.editions.push(edition)
    groups.set(key, group)
  }
  const summary = visible.reduce(({ distance, best }, { run }) => ({
    distance: distance + run.distance, best: Math.min(best, runPace(run)),
  }), { distance: 0, best: Infinity })
  const addButton = <button className="btn race-add" type="button" onClick={() => setPicking(true)}><Plus size={15} /> Añadir carrera</button>

  return <section className="races-page">
    <PageHeading title={title} subtitle={subtitle} variant="races-heading" actions={<>
      <div className="races-toolbar">
        <div className="segments race-surfaces" role="group" aria-label="Superficie de las competiciones">
          {surfaceOptions.map(option => <button key={option.key} type="button" className={surface === option.key ? 'selected' : ''}
            aria-pressed={surface === option.key} onClick={() => setSurface(option.key)}>{option.name}</button>)}
        </div>
        <label className="select-shell race-year"><select aria-label="Año de las competiciones" value={currentYear} onChange={event => setYear(event.target.value)}>
          <option value="">Año · Todos</option>{years.map(value => <option value={value} key={value}>{value}</option>)}
        </select><ChevronDown size={13} /></label>
        {!example && addButton}
        <button className="icon-btn" type="button" aria-label="Exportar competiciones en CSV" title="Exportar CSV" disabled={!visible.length}
          onClick={() => exportEditions(visible, example)}><ArrowDownToLine size={15} /></button>
        <button className="icon-btn" type="button" aria-label="Agrupar por competición" title={grouped ? 'Vista cronológica' : 'Agrupar por competición'}
          aria-pressed={grouped} onClick={() => setGrouped(!grouped)}>{grouped ? <List size={15} /> : <PanelsTopLeft size={15} />}</button>
      </div>
      {controls}
    </>} />
    {error && <Notice message={error} error />}
    {!runs && !error && <p className="race-loading" role="status">Cargando competiciones…</p>}
    {runs && <>
      <div className="card race-overview">
        <dl className="race-summary" aria-label="Resumen de competiciones">
          <div><dt>Competiciones</dt><dd>{num(visible.length)}</dd></div>
          <div><dt>Mejor ritmo</dt><dd>{visible.length ? <>{pace(summary.best)} <small>min/km</small></> : '—'}</dd></div>
          <div><dt>Distancia total</dt><dd>{num(summary.distance / 1000, 1)} <small>km</small></dd></div>
        </dl>
        <div className="race-history-filters">
          <label className="search-field race-history-search"><Search size={16} aria-hidden="true" />
            <input type="search" aria-label="Buscar competiciones" placeholder="Buscar carreras" autoComplete="off"
              value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <label className="select-shell race-distance-filter">
            <select aria-label="Distancia de las competiciones" value={distance} onChange={event => setDistance(event.target.value)}>
              <option value="">Distancia · Todas</option>
              <optgroup label="Tramos medidos">
                {distanceOptions.map(option => <option value={option.key} key={option.key}>{option.name}</option>)}
              </optgroup>
              {standardDistances.length > 0 && <optgroup label="Distancias estándar">
                {standardDistances.map(option => <option value={option.meters} key={option.meters}>{option.label}</option>)}
              </optgroup>}
            </select>
            <ChevronDown size={13} aria-hidden="true" />
          </label>
        </div>
      </div>
      {!visible.length ? <div className="card"><Empty icon={<Trophy size={21} />}
        title={editions.length ? 'Sin competiciones con estos filtros' : 'Aún no hay competiciones'}
        note={editions.length ? undefined : 'Elige una actividad y márcala como cursa para seguir sus ediciones.'}
        action={editions.length ? <button className="text-button" onClick={() => { setSearch(''); setSurface(''); setYear(''); setDistance('') }}>Limpiar filtros</button> : !example && addButton} /></div>
        : <table className="race-table" role="table" aria-label="Resultados de competiciones">
          <thead role="rowgroup"><tr role="row">{columns.map(column => <th key={column} scope="col" role="columnheader">{column}</th>)}</tr></thead>
          {grouped ? [...groups].map(([key, group]) => <tbody role="rowgroup" key={key}>
            <tr className="race-group-heading" role="row"><th colSpan={columns.length} scope="rowgroup" role="rowheader">
              <Trophy size={14} aria-hidden="true" /><span>{group.title}</span><small>{group.editions.length} {group.editions.length === 1 ? 'edición' : 'ediciones'}</small>
            </th></tr>
            {group.editions.map(edition => <RaceRow key={edition.run.id} edition={edition} open={open} />)}
          </tbody>) : <tbody role="rowgroup">{visible.map(edition => <RaceRow key={edition.run.id} edition={edition} open={open} />)}</tbody>}
        </table>}
    </>}
    {picking && <RacePicker close={() => setPicking(false)} configure={() => { setPicking(false); configure() }} select={id => { setPicking(false); add(id) }} />}
  </section>
}
