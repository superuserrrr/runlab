import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'

const root = fileURLToPath(new URL('../..', import.meta.url))
const frontend = join(root, 'frontend', 'dist')
let database
let server
let url
let browser

before(async () => {
  assert.ok(existsSync(join(frontend, 'index.html')), 'Primero ejecuta npm run build.')
  database = await mkdtemp(join(tmpdir(), 'runlab-ui-'))
  const python = process.env.RUNLAB_TEST_PYTHON || join(root, '.venv', 'bin', 'python')
  server = spawn(python, ['-m', 'uvicorn', 'runlab.main:app', '--host', '127.0.0.1', '--port', '0'], {
    cwd: root,
    env: { ...process.env, PYTHONPATH: 'backend', RUNLAB_DB: join(database, 'runlab.sqlite3'), RUNLAB_FRONTEND: frontend,
      RUNLAB_PREVIEW_DEMO: '1', RUNLAB_PASSWORD: '', RUNLAB_BIND: '127.0.0.1', RUNLAB_SYNC_MINUTES: '0',
      GARMIN_PERSONAL_API_KEY: '', GARMIN_PERSONAL_API_KEY_FILE: '' },
  })
  url = await new Promise((resolve, reject) => {
    let output = ''
    const timeout = setTimeout(() => reject(new Error(output || 'El servidor de pruebas no ha arrancado.')), 8000)
    server.stderr.on('data', chunk => {
      output += chunk
      const address = output.match(/Uvicorn running on (http:\/\/127\.0\.0\.1:\d+)/)?.[1]
      if (address) { clearTimeout(timeout); resolve(address) }
    })
    server.once('error', error => { clearTimeout(timeout); reject(error) })
    server.once('exit', () => { clearTimeout(timeout); reject(new Error(output)) })
  })
  const executablePath = process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
  browser = await chromium.launch({ executablePath })
})

after(async () => {
  await browser?.close()
  if (server?.pid && server.exitCode === null && server.signalCode === null) {
    server.kill('SIGTERM')
    await once(server, 'exit')
  }
  if (database) await rm(database, { recursive: true, force: true })
})

test('VO₂ máx. dibuja curvas y conserva los valores de las estimaciones', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    reducedMotion: 'reduce', colorScheme: 'dark' })
  try {
    await page.addInitScript(() => {
      const curve = CanvasRenderingContext2D.prototype.bezierCurveTo
      const stroke = CanvasRenderingContext2D.prototype.stroke
      const start = CanvasRenderingContext2D.prototype.beginPath
      const curved = new WeakSet()
      window.runlabCurvedStrokes = 0
      CanvasRenderingContext2D.prototype.beginPath = function(...args) {
        curved.delete(this)
        return start.apply(this, args)
      }
      CanvasRenderingContext2D.prototype.bezierCurveTo = function(...args) {
        curved.add(this)
        return curve.apply(this, args)
      }
      CanvasRenderingContext2D.prototype.stroke = function(...args) {
        if (curved.has(this) && this.canvas.closest('.vo2-chart') && this.strokeStyle === '#69d3c3') window.runlabCurvedStrokes++
        return stroke.apply(this, args)
      }
    })
    await page.goto(url + '/#vo2')
    await page.locator('.vo2-chart canvas').waitFor()
    await page.waitForFunction(() => window.runlabCurvedStrokes > 0)
    const previousStrokes = await page.evaluate(() => window.runlabCurvedStrokes)
    await page.getByRole('button', { name: '3 meses', exact: true }).tap()
    await page.waitForFunction(count => window.runlabCurvedStrokes > count, previousStrokes)
    await page.getByRole('checkbox', { name: 'Media móvil (3)' }).check()
    await page.locator('.vo2-history').getByText('3 registros en el periodo').waitFor()
    const chart = page.locator('.vo2-chart')
    const bounds = await chart.boundingBox()
    await chart.tap({ position: { x: bounds.width - 26, y: bounds.height / 2 } })
    await chart.getByText('49,8 mL·kg⁻¹·min⁻¹', { exact: true }).waitFor()
    const samples = page.locator('.vo2-history tbody tr')
    assert.deepEqual(await samples.locator('td:last-child').allTextContents(), ['49,8', '49,2', '48,9'])
    await samples.last().getByRole('button').tap()
    await page.locator('.vo2-detail').getByText('48,9 mL·kg⁻¹·min⁻¹', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [390, 390])
  } finally { await page.close() }
})

test('VO₂ máx. usa solo las estimaciones de la superficie seleccionada', async () => {
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  try {
    await page.addInitScript(() => localStorage.setItem('runlab-example', 'false'))
    await page.route(/\/api\/vo2-max\?example=false$/, route => route.fulfill({ json: [
      { id: 1, started: '2026-01-01T10:00:00', name: 'Trail de enero', surface: 'trail', vo2_max: 48 },
      { id: 2, started: '2026-01-31T10:00:00', name: 'Segundo trail', surface: 'trail', vo2_max: 49 },
      { id: 3, started: '2026-03-02T10:00:00', name: 'Trail de marzo', surface: 'trail', vo2_max: 50 },
      { id: 4, started: '2026-03-03T10:00:00', name: 'Rodaje de asfalto', surface: 'asfalto', vo2_max: 52 },
    ] }))
    await page.goto(url + '/#vo2')
    await page.getByText('Estimaciones del reloj Garmin', { exact: true }).waitFor()
    const filter = page.getByLabel('Superficie del VO₂ máx.')
    await filter.selectOption('trail')
    const summary = page.locator('.vo2-summary')
    await summary.getByText('Regresión lineal por 30 días · Trail', { exact: true }).waitFor()
    await summary.getByText('+1,0 mL·kg⁻¹·min⁻¹ / mes', { exact: true }).waitFor()
    await page.locator('.vo2-detail').getByText('Trail de marzo', { exact: true }).waitFor()
    const values = page.locator('.vo2-history tbody td:last-child')
    assert.deepEqual(await values.allTextContents(), ['50,0', '49,0', '48,0'])
    await filter.selectOption('pista')
    await page.getByText('Sin estimaciones para estos filtros', { exact: true }).waitFor()
    await filter.selectOption('')
    await page.getByText('Regresión lineal por 30 días · Todas las superficies', { exact: true }).waitFor()
    assert.deepEqual(await values.allTextContents(), ['52,0', '50,0', '49,0', '48,0'])
  } finally { await page.close() }
})

test('el panel compara el año en curso hasta el mismo día del año anterior', async () => {
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  try {
    const file = Buffer.from('Activity Type,Date,Title,Distance,Time\n' +
      'Running,2026-04-04 10:00:00,Rodaje actual,10,00:55:00\n' +
      'Running,2025-04-04 10:00:00,Rodaje de referencia,10,00:55:00\n' +
      'Running,2025-12-03 10:00:00,Rodaje fuera del tramo,20,01:55:00\n')
    const result = await page.request.post(url + '/api/import', {
      multipart: { files: { name: 'carreras-de-prueba.csv', mimeType: 'text/csv', buffer: file } },
    })
    assert.equal(result.status(), 200)
    assert.equal((await result.json()).added, 3)
    await page.addInitScript(() => localStorage.setItem('runlab-example', 'false'))
    await page.route('**/api/status', async route => {
      const response = await route.fetch()
      await route.fulfill({ json: { ...await response.json(), today: '2026-06-01' } })
    })
    await page.route('**/api/comparison?**', async route => {
      const request = new URL(route.request().url())
      request.searchParams.set('anchor', '2026-06-01')
      const response = await route.fetch({ url: request.href })
      await route.fulfill({ response })
    })
    await page.goto(url)
    await page.getByRole('button', { name: /Distancia total, 10,0 km.*Sin variación frente al periodo comparado/ }).waitFor()
    await page.getByText('Hasta el 1 jun de cada año').waitFor()
  } finally { await page.close() }
})

test('Competiciones conserva la referencia al filtrar y permite añadir una actividad', async () => {
  const page = await browser.newPage({ viewport: { width: 1376, height: 900 }, reducedMotion: 'reduce', colorScheme: 'dark' })
  try {
    const file = Buffer.from('Activity Type,Date,Title,Distance,Time,Event Type\n' +
      'Running,2026-03-15 10:00:00,10K del Puerto 2026,10,00:43:00,Race\n' +
      'Running,2025-03-16 10:00:00,10K del Puerto (2025),10,00:47:00,Race\n' +
      'Trail Running,2025-11-02 10:00:00,Trail del Mirador,12,01:10:00,Race\n' +
      'Running,2025-02-02 10:00:00,Cursa de la Vila,5,00:26:00,Race\n' +
      'Running,2025-09-10 10:00:00,Cursa de Set,7.5,00:38:00,Race\n' +
      'Running,2025-10-12 10:00:00,Mitja de la Ribera,21.0975,01:50:00,Race\n' +
      'Trail Running,2026-09-13 10:00:00,Ultra del Pinar,30,03:30:00,Race\n' +
      'Running,2026-10-04 10:00:00,Carrera del Faro,5,00:22:00,Training\n')
    const result = await page.request.post(url + '/api/import', {
      multipart: { files: { name: 'competiciones-de-prueba.csv', mimeType: 'text/csv', buffer: file } },
    })
    assert.equal(result.status(), 200)
    assert.equal((await result.json()).added, 8)
    await page.addInitScript(() => localStorage.setItem('runlab-example', 'false'))
    await page.goto(url + '/#races')
    const table = page.getByRole('table', { name: 'Resultados de competiciones' })
    await table.getByRole('button', { name: 'Trail del Mirador', exact: true }).waitFor()
    await table.getByText('2 ediciones', { exact: true }).waitFor()
    const distance = page.getByLabel('Distancia de las competiciones')
    for (const [label, expected] of [
      ['Hasta 5 km', ['Cursa de la Vila']],
      ['5–10 km', ['Cursa de Set']],
      ['Más de 21,1 km', ['Ultra del Pinar']],
    ]) {
      await distance.selectOption({ label })
      assert.deepEqual(await table.getByRole('button').allTextContents(), expected)
    }
    await distance.selectOption({ label: '10–21,1 km' })
    assert.deepEqual(await table.getByRole('button').allTextContents(),
      ['10K del Puerto 2026', '10K del Puerto (2025)', 'Trail del Mirador', 'Mitja de la Ribera'])
    const search = page.getByRole('searchbox', { name: 'Buscar competiciones' })
    await search.fill('PUÉRTO 2025')
    await table.getByRole('button', { name: '10K del Puerto (2025)', exact: true }).waitFor()
    assert.equal(await table.getByRole('button', { name: '10K del Puerto 2026', exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Trail', exact: true }).click()
    await page.getByText('Sin competiciones con estos filtros').waitFor()
    await page.getByRole('button', { name: 'Limpiar filtros' }).click()
    assert.equal(await search.inputValue(), '')
    assert.equal(await distance.inputValue(), '')
    await page.getByRole('button', { name: 'Agrupar por competición' }).click()
    assert.equal(await table.getByText('2 ediciones', { exact: true }).count(), 0)
    await page.getByRole('button', { name: 'Trail', exact: true }).click()
    assert.equal(await table.getByRole('button', { name: '10K del Puerto' }).count(), 0)
    await page.getByRole('button', { name: 'Todas', exact: true }).click()
    await page.getByLabel('Año de las competiciones').selectOption('2026')
    await distance.selectOption({ label: '10–21,1 km' })
    assert.equal(await table.getByRole('button', { name: '10K del Puerto 2026', exact: true }).count(), 1)
    await table.getByText('−0:24 min/km').waitFor()
    await table.getByText('Récord 10 km').waitFor()
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar competiciones en CSV' }).click()])
    const exported = await readFile(await download.path(), 'utf8')
    assert.match(exported, /10K del Puerto.*2026-03-15/)
    assert.doesNotMatch(exported, /2025-03-16|Trail del Mirador|Ultra del Pinar/)
    await page.getByRole('button', { name: 'Agrupar por competición' }).click()
    await table.getByText('1 edición').waitFor()

    await page.setViewportSize({ width: 390, height: 844 })
    await distance.selectOption('')
    assert.deepEqual(await page.evaluate(() => [innerWidth, document.documentElement.scrollWidth]), [390, 390])
    await page.getByRole('button', { name: 'Añadir carrera' }).click()
    const picker = page.getByRole('dialog', { name: 'Añadir carrera' })
    await picker.getByLabel('Buscar una actividad').fill('Carrera del Faro')
    await picker.getByRole('button', { name: /Carrera del Faro/ }).click()
    const activity = page.getByRole('dialog', { name: 'Carrera del Faro' })
    assert.equal(await activity.getByRole('checkbox', { name: 'Cursa' }).isChecked(), true)
    await activity.getByLabel('Nombre de la competición').fill('5K del Faro')
    await activity.getByRole('button', { name: 'Guardar cambios' }).click()
    await table.getByText('5K del Faro', { exact: true }).waitFor()
    await search.fill('5K del Faro')
    await table.getByRole('button', { name: 'Carrera del Faro' }).waitFor()
    assert.equal(await table.getByRole('button', { name: '10K del Puerto 2026', exact: true }).count(), 0)
  } finally { await page.close() }
})

test('Configuración muestra la versión instalada de RunLab', async () => {
  const { version } = JSON.parse(await readFile(join(root, 'frontend', 'package.json'), 'utf8'))
  const page = await browser.newPage()
  try {
    await page.goto(url + '/#settings')
    await page.getByText(`RunLab · Versión ${version}`, { exact: true }).waitFor()
  } finally { await page.close() }
})

test('Competiciones filtra por distancia estándar y muestra la distancia medida por GPS', async () => {
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  try {
    const file = Buffer.from('Activity Type,Date,Title,Distance,Time,Event Type\n' +
      'Running,2025-04-19 10:00:00,Cursa GPS del Puerto 2025,9.98,00:47:00,Race\n' +
      'Running,2026-04-18 10:00:00,Cursa GPS del Puerto 2026,10.02,00:43:00,Race\n' +
      'Running,2026-02-02 10:00:00,Cursa GPS del Parque,5.04,00:26:00,Race\n' +
      'Running,2026-10-12 10:00:00,Mitja GPS de la Ribera,21.2,01:50:00,Race\n')
    const result = await page.request.post(url + '/api/import', {
      multipart: { files: { name: 'distancias-gps.csv', mimeType: 'text/csv', buffer: file } },
    })
    assert.equal(result.status(), 200)
    assert.equal((await result.json()).added, 4)
    await page.addInitScript(() => localStorage.setItem('runlab-example', 'false'))
    await page.goto(url + '/#races')
    await page.getByRole('searchbox', { name: 'Buscar competiciones' }).fill('GPS')
    const distance = page.getByLabel('Distancia de las competiciones')
    const table = page.getByRole('table', { name: 'Resultados de competiciones' })
    const measured = table.locator('td[data-label="Distancia"]')
    await distance.selectOption({ label: '10 km' })
    await table.getByText('2 ediciones', { exact: true }).waitFor()
    assert.deepEqual(await measured.allTextContents(), ['10,02 km', '9,98 km'])
    await distance.selectOption({ label: '5 km' })
    assert.deepEqual(await measured.allTextContents(), ['5,04 km'])
    await distance.selectOption({ label: 'Media maratón' })
    assert.deepEqual(await measured.allTextContents(), ['21,20 km'])
  } finally { await page.close() }
})
