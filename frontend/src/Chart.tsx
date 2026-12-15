import { useEffect, useRef } from 'react'
import { init, use, graphic, type EChartsCoreOption } from 'echarts/core'
import { LineChart, BarChart } from 'echarts/charts'
import { GridComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { day, exactTime, formatMetric, formatVo2, num, pace, time, vo2Unit, type Comparison, type Metric, type Point, type RecordEntry, type Run, type Vo2Estimate } from './types'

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
  return {
    text: dark ? '#a7abb2' : '#68707e',
    panel: dark ? '#202124' : '#fff',
    divider: dark ? '#2b2d31' : '#eaedf1',
    ink: dark ? '#f3f2f1' : '#232632',
    main: dark ? '#ea916f' : '#e88e65',
    previous: dark ? '#9ea6b6' : '#8796b3',
  }
}

export function EvolutionChart({ data, metric, dark, bar }: { data: Comparison; metric: Metric; dark: boolean; bar: boolean }) {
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
        { offset: 0, color: dark ? 'rgba(238,145,106,0.31)' : 'rgba(246,164,128,0.40)' },
        { offset: 1, color: 'rgba(246,164,128,0.025)' },
      ]),
    } : undefined,
    barMaxWidth: 24,
    z: main ? 4 : 5,
  })
  const option: EChartsCoreOption = {
    animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    animationDuration: 680,
    animationDurationUpdate: 520,
    animationEasing: 'cubicOut',
    animationEasingUpdate: 'elasticOut',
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
  const ref = useChart(option)
  return <div ref={ref} className="evolution-chart" role="img" aria-label="Gráfica de evolución para los dos periodos seleccionados" />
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
  const colors = { ...palette(dark), neutral: dark ? '#656d7d' : '#c1cbdf' }
  const ref = useChart({
    animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    animationDuration: 530,
    animationDurationUpdate: 420,
    animationEasing: 'cubicOut',
    animationEasingUpdate: 'elasticOut',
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
      axisPointer: { type: 'shadow', shadowStyle: { color: dark ? '#68707e24' : '#8796b31a' } },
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
  })
  return <div ref={ref} className="annual-chart" role="img" aria-label={title} />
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
          { offset: 0, color: dark ? 'rgba(234,145,111,0.22)' : 'rgba(232,142,101,0.18)' },
          { offset: 1, color: 'rgba(232,142,101,0.02)' },
        ]),
      },
      data: points,
    }],
  })
  const label = milestones[0]?.label || ''
  return <div ref={ref} className="record-chart" role="img" aria-label={`Progresión de tiempo en ${label}`} />
}

export function Vo2Chart({ estimates, selectedId, average, dark, select }: {
  estimates: Vo2Estimate[]; selectedId: number; average: number; dark: boolean; select: (id: number) => void
}) {
  const colors = palette(dark)
  const accent = dark ? '#69d3c3' : '#177e76'
  const mean = dark ? '#a2aab8' : '#788699'
  const points = estimates.map(estimate => ({
    value: [Date.parse(estimate.started + 'Z'), estimate.vo2_max],
    symbolSize: estimate.id === selectedId ? 12 : 7,
    itemStyle: {
      color: estimate.id === selectedId ? accent : colors.panel,
      borderColor: accent, borderWidth: 2,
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
      axisPointer: { snap: true, lineStyle: { color: mean, type: 'dashed' } },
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
        id: 'vo2-average', type: 'line', silent: true, symbol: 'none', tooltip: { show: false },
        lineStyle: { color: mean, type: 'dashed', width: 1.1 }, data: [[first, average], [last, average]],
      }]),
      {
        id: 'vo2-estimates', type: 'line', data: points, smooth: false, symbol: 'circle', z: 3,
        showSymbol: estimates.length <= 120, lineStyle: { color: accent, width: 2.25 },
        areaStyle: {
          color: new graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: dark ? '#55cdb92c' : '#28b5a229' },
            { offset: 1, color: '#28b5a203' },
          ]),
        },
      },
    ],
  }, (index, seriesId) => {
    if (seriesId === 'vo2-estimates' && estimates[index]) select(estimates[index].id)
  })
  return <div ref={ref} className="vo2-chart" role="img" aria-label="Evolución del VO₂ máx. en el periodo elegido" />
}

export function LapsChart({ run, dark }: { run: Run; dark: boolean }) {
  const colors = palette(dark)
  const ref = useChart({
    grid: { left: 44, right: 8, top: 13, bottom: 24 },
    xAxis: { type: 'category', data: run.laps.map((_, index) => index + 1), axisLabel: { color: colors.text } },
    yAxis: { type: 'value', axisLabel: { color: colors.text, formatter: (value: number) => pace(value) },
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
  return <div ref={ref} className="laps-chart" role="img" aria-label="Ritmo medio registrado en cada parcial" />
}
