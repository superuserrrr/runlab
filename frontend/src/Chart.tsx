import { useEffect, useMemo, useRef } from 'react'
import { init, use, graphic, type EChartsCoreOption } from 'echarts/core'
import { LineChart, BarChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { day, exactTime, formatMetric, formatVo2, metrics, num, pace, time, usesWeeklyRate, vo2Unit, type Comparison, type Metric, type Point, type RecordEntry, type Run, type Vo2Estimate } from './types'

use([LineChart, BarChart, GridComponent, TooltipComponent, CanvasRenderer])


function useChart(option: EChartsCoreOption, onSeriesClick?: (dataIndex: number, seriesId: string | undefined) => void) {
  const node = useRef<HTMLDivElement>(null)
  const chart = useRef<ReturnType<typeof init> | null>(null)
  useEffect(() => {
    if (!node.current) return
    const instance = init(node.current)
    chart.current = instance
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(node.current)
    return () => {
      observer.disconnect()
      instance.dispose()
      chart.current = null
    }
  }, [])
  useEffect(() => {
    chart.current?.setOption(option, { replaceMerge: ['series'] })
  }, [option])
  useEffect(() => {
    const instance = chart.current
    if (!instance || !onSeriesClick) return
    const select = ({ dataIndex, seriesId }: { dataIndex?: number; seriesId?: string }) => {
      if (dataIndex !== undefined) onSeriesClick(dataIndex, seriesId)
    }
    instance.on('click', 'series', select)
    return () => { instance.off('click', select) }
  }, [onSeriesClick])
  return node
}


function palette(dark: boolean) {
  const styles = getComputedStyle(document.documentElement)
  const read = (key: string) => styles.getPropertyValue(`--chart-${dark ? 'dark' : 'light'}-${key}`).trim()
  return {
    text: read('text'), panel: read('panel'), divider: read('grid'), ink: read('ink'),
    main: read('main'), previous: read('previous'), neutral: read('neutral'), vo2: read('vo2'), median: read('median'),
  }
}

export function EvolutionChart({ data, metric, dark, bar }: { data: Comparison; metric: Metric; dark: boolean; bar: boolean }) {
  const option = useMemo<EChartsCoreOption>(() => {
    const colors = palette(dark)
    const rawPointCount = Math.max(data.primary.length, data.secondary.length)
    const pointCount = !bar && rawPointCount === 1 ? 2 : rawPointCount
    const pad = (points: Point[]) => Array.from({ length: pointCount }, (_, index) => {
      if (rawPointCount === 1) return points[0]?.[metric] ?? null
      return points[index]?.[metric] ?? null
    })
    const labels = Array.from({ length: pointCount }, (_, index) =>
      data.primary[index]?.label || data.secondary[index]?.label || '')
    const range = (point: Point) => point.start === point.end ? day(point.start) : `${day(point.start)} – ${day(point.end)}`
    const line = (values: (number | null)[], main: boolean) => ({
      id: main ? 'main' : 'previous',
      type: bar ? 'bar' : 'line',
      data: values,
      name: main ? 'Principal' : 'Comparación',
      smooth: 0.43,
      smoothMonotone: 'x',
      showSymbol: false,
      symbol: 'circle',
      symbolSize: 8,
      emphasis: { scale: 1.24, focus: 'none' },
      itemStyle: { color: main ? colors.main : colors.previous, borderRadius: [5, 5, 0, 0] },
      lineStyle: { color: main ? colors.main : colors.previous, width: main ? 3 : 1.5, type: main ? 'solid' : 'dashed' },
      areaStyle: main && !bar ? {
        color: new graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: colors.main + (dark ? '4f' : '40') },
          { offset: 1, color: colors.main + '06' },
        ]),
      } : undefined,
      barMaxWidth: 24,
      z: main ? 4 : 5,
    })
    return {
      animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      animationDuration: 680,
      animationDurationUpdate: 520,
      animationEasing: 'cubicOut',
      animationEasingUpdate: 'cubicOut',
      textStyle: { fontFamily: 'system-ui, sans-serif' },
      grid: { left: 60, right: 16, top: 21, bottom: 29 },
      xAxis: {
        type: 'category', data: labels, boundaryGap: bar,
        axisLine: { lineStyle: { color: colors.divider } }, axisTick: { show: false },
        axisLabel: { color: colors.text, fontSize: 11, margin: 12, hideOverlap: true, showMaxLabel: true,
          interval: pointCount > 18 ? Math.ceil(pointCount / 10) - 1 : 'auto' },
      },
      yAxis: {
        type: 'value', scale: !bar && metric === 'pace', splitNumber: 4, minInterval: metric === 'count' ? 1 : 0,
        min: bar ? 0 : undefined,
        inverse: !bar && metric === 'pace',
        axisLabel: { color: colors.text, fontSize: 11, margin: 11, formatter: (value: number) => formatMetric(value, metric, false) },
        splitLine: { lineStyle: { color: colors.divider, type: 'dashed' } },
      },
      tooltip: {
        trigger: 'axis', triggerOn: 'mousemove|click', confine: true, backgroundColor: colors.panel,
        borderColor: colors.divider, textStyle: { color: colors.ink, fontSize: 12 }, padding: [11, 13],
        axisPointer: { type: 'line', lineStyle: { color: colors.previous, type: 'dashed' } },
        formatter: (entries: { dataIndex: number }[]) => {
          const index = rawPointCount === 1 ? 0 : entries[0]?.dataIndex ?? 0
          const entry = (point: Point | undefined, color: string) => !point ? '' :
            `<div style="display:flex;gap:14px;align-items:center;margin-top:5px"><i style="width:7px;height:7px;border-radius:50%;background:${color}"></i><span>${range(point)} · ${point.start.slice(0, 4)}</span><b style="margin-left:auto">${formatMetric(point[metric], metric)}</b></div>`
          return entry(data.primary[index], colors.main) + entry(data.secondary[index], colors.previous)
        },
      },
      series: [line(pad(data.primary), true), line(pad(data.secondary), false)],
    }
  }, [data, metric, dark, bar])
  const ref = useChart(option)
  const last = data.primary.at(-1)
  const totalKey = metric === 'accumulated' ? 'km' : metric
  const weekly = usesWeeklyRate(data) && (totalKey === 'km' || totalKey === 'count' || totalKey === 'elevation')
  const key = weekly ? `${totalKey}_per_week` as 'km_per_week' | 'count_per_week' | 'elevation_per_week' : totalKey
  const previous = data.previous[key]
  const current = data.total[key]
  const change = current != null && previous && data.previous.count > 0 ? (current - previous) / previous * 100 : null
  const direction = metric === 'pace' ? (change && change < 0 ? 'más rápido' : 'más lento') : (change && change < 0 ? 'menos' : 'más')
  const description = metrics.find(item => item.key === metric)?.name
  const latest = last ? `${formatMetric(last[metric], metric)} en el último tramo hasta el ${day(last.end)}.` : ''
  const variation = change == null ? 'Sin referencia porcentual.'
    : Math.abs(change) < 0.05 ? 'Sin variación frente al periodo comparado.'
    : `${num(Math.abs(change), 1)} % ${direction}${weekly ? ' por semana' : ''} que en el periodo comparado.`
  return <div ref={ref} className="evolution-chart" role="img" aria-label={`${description}. ${latest} ${variation}`} />
}

type BarTone = 'main' | 'previous' | 'neutral'

export interface DistanceBarSeries {
  name: string
  values: number[]
  tone: BarTone
  tones?: BarTone[]
}

export function DistanceBars({ labels, bars, dark, title, showValues }: {
  labels: string[]; bars: DistanceBarSeries[]; dark: boolean; title: string; showValues: boolean
}) {
  const option = useMemo<EChartsCoreOption>(() => {
    const colors = palette(dark)
    return {
      animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      animationDuration: 530,
      animationDurationUpdate: 420,
      animationEasing: 'cubicOut',
      animationEasingUpdate: 'cubicOut',
      textStyle: { fontFamily: 'system-ui, sans-serif' },
      grid: { left: 60, right: 12, top: 16, bottom: 28 },
      xAxis: {
        type: 'category', data: labels,
        axisLine: { lineStyle: { color: colors.divider } }, axisTick: { show: false },
        axisLabel: { color: colors.text, fontSize: 11, margin: 11, hideOverlap: true, showMaxLabel: true },
      },
      yAxis: {
        type: 'value', min: 0, splitNumber: 3,
        axisLabel: {
          color: colors.text, fontSize: 11, margin: 10,
          formatter: (value: number) => num(value, Number.isInteger(value) ? 0 : 2) + ' km',
        },
        splitLine: { lineStyle: { color: colors.divider, type: 'dashed' } },
      },
      tooltip: {
        trigger: 'axis', triggerOn: 'mousemove|click', confine: true,
        backgroundColor: colors.panel, borderColor: colors.divider, textStyle: { color: colors.ink, fontSize: 12 },
        axisPointer: { type: 'shadow', shadowStyle: { color: colors.previous + (dark ? '24' : '1a') } },
        valueFormatter: (value: number) => formatMetric(value, 'km'),
      },
      series: bars.map(bar => ({
        id: bar.tone,
        name: bar.name,
        type: 'bar',
        barMaxWidth: bars.length > 1 ? 28 : 62,
        barGap: '22%',
        label: {
          show: showValues, position: 'top', color: colors.text, fontSize: 11,
          formatter: ({ value }: { value: number }) => value > 0 ? num(value, Math.round(value * 10) % 10 ? 1 : 0) : '',
        },
        data: bar.values.map((value, index) => ({
          value,
          itemStyle: { color: colors[bar.tones?.[index] ?? bar.tone], borderRadius: [6, 6, 0, 0] },
        })),
      })),
    }
  }, [labels, bars, dark, showValues])
  const ref = useChart(option)
  return <div ref={ref} className="annual-chart" role="img" aria-label={`${title}. ${labels.at(-1) || 'Último tramo'}: ${bars.map(bar => `${bar.name} ${formatMetric(bar.values.at(-1), 'km')}`).join(', ')}.`} />
}

export function RecordChart({ milestones, dark }: { milestones: RecordEntry[]; dark: boolean }) {
  const colors = palette(dark)
  const active = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const points = milestones.map(mark => [Date.parse(mark.started + 'Z'), mark.seconds])
  const elapsedDays = (points[points.length - 1][0] - points[0][0]) / 86_400_000
  const axisDate = new Intl.DateTimeFormat('es-ES', elapsedDays < 90
    ? { day: 'numeric', month: 'short', timeZone: 'UTC' }
    : { month: 'short', year: '2-digit', timeZone: 'UTC' })
  const ref = useChart({
    animation: active,
    animationDuration: 570,
    textStyle: { fontFamily: 'system-ui, sans-serif' },
    grid: { left: 58, right: 20, top: 16, bottom: 30 },
    xAxis: {
      type: 'time', splitNumber: 4, boundaryGap: ['5%', '5%'],
      axisLabel: { color: colors.text, fontSize: 11, hideOverlap: true, formatter: (value: number) => axisDate.format(value) },
      axisLine: { lineStyle: { color: colors.divider } }, axisTick: { show: false }, splitLine: { show: false },
    },
    yAxis: {
      type: 'value', scale: true, splitNumber: 4, minInterval: 1,
      axisLabel: { color: colors.text, fontSize: 11, formatter: (value: number) => time(value) },
      splitLine: { lineStyle: { color: colors.divider, type: 'dashed' } },
    },
    tooltip: {
      trigger: 'item', triggerOn: 'mousemove|click', confine: true,
      backgroundColor: colors.panel, borderColor: colors.divider, textStyle: { color: colors.ink, fontSize: 12 },
      formatter: ({ dataIndex }: { dataIndex: number }) => {
        const mark = milestones[dataIndex]
        if (!mark) return ''
        return `${day(mark.started, { day: 'numeric', month: 'short', year: 'numeric' })}<br><b>${exactTime(mark.seconds)}</b>`
      },
    },
    series: [{
      type: 'line', step: 'end', symbol: 'circle', symbolSize: 10, showSymbol: true,
      lineStyle: { width: 2, color: colors.main },
      itemStyle: { color: colors.main, borderColor: colors.panel, borderWidth: 2 },
      emphasis: { scale: 1.4 },
      areaStyle: {
        color: new graphic.LinearGradient(0, 0, 0, 1, [
          { offset: 0, color: colors.main + (dark ? '38' : '2e') },
          { offset: 1, color: colors.main + '05' },
        ]),
      },
      data: points,
    }],
  })
  const label = milestones[0]?.label || ''
  return <div ref={ref} className="record-chart" role="img" aria-label={`Progresión de tiempo en ${label}`} />
}

export function Vo2Chart({ estimates, selectedId, median, rolling, dark, select }: {
  estimates: Vo2Estimate[]; selectedId: number; median: number; rolling: boolean; dark: boolean; select: (id: number) => void
}) {
  const colors = palette(dark)
  const accent = colors.vo2
  const points = estimates.map(estimate => ({
    value: [Date.parse(estimate.started + 'Z'), estimate.vo2_max],
    symbolSize: estimate.id === selectedId ? 12 : 7,
    itemStyle: {
      color: estimate.id === selectedId ? accent : colors.panel,
      borderColor: accent, borderWidth: 2,
      opacity: rolling && estimate.id !== selectedId ? 0.65 : 1,
    },
  }))
  const first = points[0].value[0]
  const last = points[points.length - 1].value[0]
  const elapsedDays = (last - first) / 86_400_000
  const axisDate = new Intl.DateTimeFormat('es-ES', elapsedDays < 95
    ? { day: 'numeric', month: 'short', timeZone: 'UTC' }
    : { month: 'short', year: '2-digit', timeZone: 'UTC' })
  const ref = useChart({
    animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    animationDuration: 440,
    animationEasing: 'cubicOut',
    animationEasingUpdate: 'cubicOut',
    grid: { left: 44, right: 18, top: 20, bottom: 30 },
    textStyle: { fontFamily: 'system-ui, sans-serif' },
    xAxis: {
      type: 'time', splitNumber: 5, boundaryGap: ['3%', '3%'],
      min: first === last ? first - 86_400_000 : undefined,
      max: first === last ? last + 86_400_000 : undefined,
      axisLabel: { color: colors.text, fontSize: 11, hideOverlap: true, formatter: (value: number) => axisDate.format(value) },
      axisTick: { show: false }, axisLine: { lineStyle: { color: colors.divider } }, splitLine: { show: false },
    },
    yAxis: {
      type: 'value', scale: true, splitNumber: 4, minInterval: 0.5,
      axisLabel: { color: colors.text, fontSize: 11, formatter: (value: number) => num(value, Number.isInteger(value) ? 0 : 1) },
      splitLine: { lineStyle: { color: colors.divider, type: 'dashed' } },
    },
    tooltip: {
      trigger: 'axis', triggerOn: 'mousemove|click', confine: true,
      axisPointer: { snap: true, lineStyle: { color: colors.median, type: 'dashed' } },
      backgroundColor: colors.panel, borderColor: colors.divider, textStyle: { color: colors.ink, fontSize: 12 },
      formatter: (entries: { seriesId: string; dataIndex: number }[]) => {
        const index = entries.find(entry => entry.seriesId === 'vo2-estimates')?.dataIndex
        if (index === undefined) return ''
        const item = estimates[index]
        return `${day(item.started, { day: 'numeric', month: 'long', year: 'numeric' })}<br><b>${formatVo2(item.vo2_max)} ${vo2Unit}</b>`
      },
    },
    series: [
      ...(first === last ? [] : [{
        id: 'vo2-median', type: 'line', silent: true, symbol: 'none', tooltip: { show: false },
        lineStyle: { color: colors.median, type: 'dashed', width: 1.1 }, data: [[first, median], [last, median]],
      }]),
      ...(rolling ? [{
        id: 'vo2-rolling', type: 'line', silent: true, symbol: 'none', tooltip: { show: false }, z: 2,
        smooth: 0.43, smoothMonotone: 'x', lineStyle: { color: accent, width: 1.7, opacity: 0.65 },
        data: points.map((point, index) => {
          const window = estimates.slice(Math.max(0, index - 2), index + 1)
          return [point.value[0], window.reduce((total, item) => total + item.vo2_max, 0) / window.length]
        }),
      }] : []),
      {
        id: 'vo2-estimates', type: 'line', data: points, smooth: 0.43, smoothMonotone: 'x', symbol: 'circle', z: 3,
        showSymbol: estimates.length <= 120, lineStyle: { color: accent, width: 2.25, opacity: rolling ? 0.24 : 1 },
        areaStyle: {
          opacity: rolling ? 0 : 1,
          color: new graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: accent + '29' },
            { offset: 1, color: accent + '03' },
          ]),
        },
      },
    ],
  }, (index, seriesId) => {
    if (seriesId === 'vo2-estimates' && estimates[index]) select(estimates[index].id)
  })
  const latest = estimates[estimates.length - 1]
  return <div ref={ref} className="vo2-chart" role="img"
    aria-label={`Evolución del VO₂ máx. Última estimación: ${formatVo2(latest.vo2_max)} ${vo2Unit} el ${day(latest.started)}.`} />
}

export function LapsChart({ run, dark }: { run: Run; dark: boolean }) {
  const colors = palette(dark)
  const ref = useChart({
    animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    animationEasing: 'cubicOut', animationEasingUpdate: 'cubicOut',
    grid: { left: 44, right: 8, top: 23, bottom: 24 },
    xAxis: { type: 'category', data: run.laps.map((_, index) => index + 1), axisLabel: { color: colors.text } },
    yAxis: { type: 'value', name: 'min/km', nameGap: 8, nameTextStyle: { color: colors.text, fontSize: 10 },
      axisLabel: { color: colors.text, formatter: (value: number) => pace(value) },
      splitLine: { lineStyle: { color: colors.divider, type: 'dashed' } } },
    tooltip: { trigger: 'axis', triggerOn: 'mousemove|click', confine: true, backgroundColor: colors.panel,
      textStyle: { color: colors.ink }, borderColor: colors.divider,
      formatter: (items: { dataIndex: number }[]) => {
        const index = items[0]?.dataIndex ?? 0
        const lap = run.laps[index]
        return lap ? `Parcial ${index + 1} · ${num(lap.distance / 1000, 2)} km<br><b>${time(lap.seconds)}</b>` : ''
      },
    },
    series: [{ type: 'bar', barMaxWidth: 28, data: run.laps.map(lap => lap.distance ? lap.seconds * 1000 / lap.distance : null),
      itemStyle: { color: colors.main, borderRadius: [5, 5, 0, 0] } }],
  })
  return <div ref={ref} className="laps-chart" role="img" aria-label={`Ritmo de ${run.laps.length} parciales en minutos por kilómetro`} />
}
