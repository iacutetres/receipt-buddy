'use client';

import { useMemo } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export type TrendMetricType = 'spending' | 'price' | 'frequency';

export type TrendChartPoint = {
  x: string;
  label?: string;
  value: number;
  baseline?: number | null;
  rollingAvg?: number | null;
  total?: number | null;
  sharePct?: number | null;
};

type TrendChartProps = {
  data: TrendChartPoint[];
  metricType: TrendMetricType;
  unit: string;
  showBaseline?: boolean;
  showRollingAvg?: boolean;
  showShare?: boolean;
  compareVsTotal?: boolean;
  highlightEntity?: string;
  height?: number;
};

type EnrichedPoint = TrendChartPoint & {
  computedBaseline: number;
  computedRollingAvg: number;
  computedSharePct: number;
  deltaVsBaselinePct: number;
  stateText: string;
  trendText: string;
  anomalyText: string;
};

function formatCurrency(value: number) {
  return new Intl.NumberFormat('es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: 2,
  }).format(value);
}

function formatMetricValue(value: number, metricType: TrendMetricType, unit: string) {
  if (metricType === 'frequency') {
    return `${value.toFixed(1)} ${unit}`;
  }
  return `${formatCurrency(value)}${unit ? ` ${unit}` : ''}`;
}

function formatAxisValue(value: number, metricType: TrendMetricType, unit: string) {
  if (metricType === 'frequency') return `${Math.round(value)}`;
  if (metricType === 'price') return `${value.toFixed(2)}${unit ? ` ${unit}` : ''}`;
  return `${Math.round(value)}€`;
}

function getStateText(deltaVsBaselinePct: number) {
  if (deltaVsBaselinePct >= 5) return 'por encima de media';
  if (deltaVsBaselinePct <= -5) return 'por debajo de media';
  return 'estable';
}

function getTrendText(prevValue: number | null, currentValue: number) {
  if (prevValue == null || prevValue <= 0) return 'estable';
  const pct = ((currentValue - prevValue) / prevValue) * 100;
  if (pct >= 3) return 'al alza';
  if (pct <= -3) return 'a la baja';
  return 'estable';
}

function getAnomalyText(values: number[], currentValue: number) {
  if (values.length < 5) return 'sin señal fuerte';
  const mean = values.reduce((acc, value) => acc + value, 0) / values.length;
  const variance = values.reduce((acc, value) => acc + (value - mean) ** 2, 0) / values.length;
  const stdDev = Math.sqrt(variance);
  if (stdDev === 0) return 'sin señal fuerte';
  const zScore = (currentValue - mean) / stdDev;
  if (zScore >= 1.8) return 'pico anómalo';
  if (zScore <= -1.8) return 'caída anómala';
  return 'sin señal fuerte';
}

function TrendTooltip({
  active,
  payload,
  metricType,
  unit,
  showBaseline,
  showRollingAvg,
  showShare,
}: {
  active?: boolean;
  payload?: Array<{ payload: EnrichedPoint }>;
  metricType: TrendMetricType;
  unit: string;
  showBaseline: boolean;
  showRollingAvg: boolean;
  showShare: boolean;
}) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white px-3 py-2.5 shadow-md">
      <p className="text-xs text-slate-500">Mes: {point.label ?? point.x}</p>
      <p className="text-base font-semibold text-slate-900">
        {formatMetricValue(point.value, metricType, unit)}
      </p>
      {showShare ? (
        <p className="text-sm text-slate-700">
          Share: <span className="font-semibold text-blue-700">{point.computedSharePct.toFixed(1)}%</span>
        </p>
      ) : null}
      <p className="text-sm text-slate-700">
        Delta vs media:{' '}
        <span className={point.deltaVsBaselinePct >= 0 ? 'font-semibold text-red-700' : 'font-semibold text-emerald-700'}>
          {point.deltaVsBaselinePct >= 0 ? '+' : ''}
          {point.deltaVsBaselinePct.toFixed(1)}%
        </span>
      </p>
      <p className="text-sm text-slate-700">
        Estado: <span className="font-semibold text-slate-900">{point.stateText}</span>
      </p>
      <p className="text-sm text-slate-700">
        Tendencia: <span className="font-semibold text-slate-900">{point.trendText}</span>
      </p>
      <p className="text-sm text-slate-700">
        Señal: <span className="font-semibold text-slate-900">{point.anomalyText}</span>
      </p>
      {showBaseline ? (
        <p className="text-sm text-slate-700">
          Media histórica:{' '}
          <span className="font-semibold text-slate-900">
            {formatMetricValue(point.computedBaseline, metricType, unit)}
          </span>
        </p>
      ) : null}
      {showRollingAvg ? (
        <p className="text-sm text-slate-700">
          Rolling avg:{' '}
          <span className="font-semibold text-slate-900">
            {formatMetricValue(point.computedRollingAvg, metricType, unit)}
          </span>
        </p>
      ) : null}
    </div>
  );
}

export function TrendChart({
  data,
  metricType,
  unit,
  showBaseline = true,
  showRollingAvg = true,
  showShare = false,
  compareVsTotal = false,
  highlightEntity,
  height = 360,
}: TrendChartProps) {
  const enrichedData = useMemo<EnrichedPoint[]>(() => {
    let running = 0;
    const values = data.map((d) => d.value);
    return data.map((point, index) => {
      running += point.value;
      const computedBaseline = point.baseline ?? running / (index + 1);
      const rollingWindow = values.slice(Math.max(0, index - 2), index + 1);
      const computedRollingAvg =
        point.rollingAvg ?? rollingWindow.reduce((acc, value) => acc + value, 0) / Math.max(1, rollingWindow.length);
      const computedSharePct =
        point.sharePct ?? (compareVsTotal && point.total && point.total > 0 ? (point.value / point.total) * 100 : 0);
      const deltaVsBaselinePct =
        computedBaseline > 0 ? ((point.value - computedBaseline) / computedBaseline) * 100 : 0;
      const previousValue = index > 0 ? values[index - 1] : null;
      return {
        ...point,
        computedBaseline,
        computedRollingAvg,
        computedSharePct,
        deltaVsBaselinePct,
        stateText: getStateText(deltaVsBaselinePct),
        trendText: getTrendText(previousValue, point.value),
        anomalyText: getAnomalyText(values, point.value),
      };
    });
  }, [compareVsTotal, data]);

  return (
    <div className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={enrichedData} margin={{ top: 12, right: 8, left: -10, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" />
          <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} />
          <YAxis
            yAxisId="left"
            tickFormatter={(v) => formatAxisValue(Number(v), metricType, unit)}
            tick={{ fontSize: 12, fill: '#64748b' }}
            tickLine={false}
            axisLine={false}
            width={66}
          />
          {showShare ? (
            <YAxis
              yAxisId="right"
              orientation="right"
              domain={[0, 100]}
              tickFormatter={(v) => `${Math.round(Number(v))}%`}
              tick={{ fontSize: 12, fill: '#64748b' }}
              tickLine={false}
              axisLine={false}
              width={48}
            />
          ) : null}
          <Tooltip
            content={
              <TrendTooltip
                metricType={metricType}
                unit={unit}
                showBaseline={showBaseline}
                showRollingAvg={showRollingAvg}
                showShare={showShare}
              />
            }
          />
          <Legend />
          <Line
            yAxisId="left"
            type="monotone"
            dataKey="value"
            name={highlightEntity ?? 'Valor'}
            stroke="#2563eb"
            strokeWidth={3}
            dot={false}
            activeDot={{ r: 5, strokeWidth: 2 }}
          />
          {showBaseline ? (
            <Line
              yAxisId="left"
              type="monotone"
              dataKey="computedBaseline"
              name="Media histórica"
              stroke="#0f766e"
              strokeWidth={2}
              dot={false}
              strokeDasharray="3 3"
            />
          ) : null}
          {showRollingAvg ? (
            <Line
              yAxisId="left"
              type="monotone"
              dataKey="computedRollingAvg"
              name="Rolling avg"
              stroke="#f59e0b"
              strokeWidth={2}
              dot={false}
            />
          ) : null}
          {showShare ? (
            <Line
              yAxisId="right"
              type="monotone"
              dataKey="computedSharePct"
              name="Share vs total"
              stroke="#7c3aed"
              strokeWidth={2}
              dot={false}
              strokeDasharray="5 4"
            />
          ) : null}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
