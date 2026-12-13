import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Code2, Download } from 'lucide-react';
import type { DashboardChartSpec } from '../../types/analytics';
import { downloadCsvFile } from '../../services/api';

const CHART_COLORS = ['#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#14B8A6', '#64748B'];

type ChartKind = 'bar' | 'line' | 'area' | 'pie' | 'scatter';

interface InteractiveChartCardProps {
  chart: DashboardChartSpec;
  darkMode: boolean;
  onOpenInSql?: (sql: string) => void;
}

export function InteractiveChartCard({ chart, darkMode, onOpenInSql }: InteractiveChartCardProps) {
  const [chartType, setChartType] = useState<ChartKind>(chart.chartType);
  const [filterText, setFilterText] = useState('');
  const [showSql, setShowSql] = useState(false);

  const filteredData = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const base = q
      ? chart.data.filter((row) => String(row[chart.xKey] ?? '').toLowerCase().includes(q))
      : chart.data;
    return base.map((row) => ({
      ...row,
      [chart.yKey]: Number(row[chart.yKey] ?? 0),
    }));
  }, [chart.data, chart.xKey, chart.yKey, filterText]);

  const axisColor = darkMode ? '#94A3B8' : '#64748B';
  const gridColor = darkMode ? '#1F2937' : '#E2E8F0';
  const tooltipStyle = {
    backgroundColor: darkMode ? '#111827' : '#FFFFFF',
    borderColor: darkMode ? '#374151' : '#E2E8F0',
    borderRadius: '8px',
    fontSize: '12px',
    color: darkMode ? '#F1F5F9' : '#0F172A',
  };

  const formatAxisNumber = (val: number) => {
    if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (Math.abs(val) >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
    return String(val);
  };

  const chartTypes: { id: ChartKind; label: string }[] = [
    { id: 'bar', label: 'Bar' },
    { id: 'line', label: 'Line' },
    { id: 'area', label: 'Area' },
    { id: 'pie', label: 'Pie' },
    { id: 'scatter', label: 'Scatter' },
  ];

  const handleExport = () => {
    const cols = filteredData.length > 0 ? Object.keys(filteredData[0]) : [chart.xKey, chart.yKey];
    downloadCsvFile(`${chart.datasetTable}_${chart.xKey}.csv`, cols, filteredData);
  };

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 leading-snug">
            {chart.title}
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {chart.subtitle}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div
            role="group"
            aria-label={`Chart type for ${chart.title}`}
            className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800/80 p-0.5"
          >
            {chartTypes.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setChartType(t.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartType === t.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowSql((v) => !v)}
            aria-label={`Toggle SQL query for ${chart.title}`}
            title="Inspect SQL"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Code2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleExport}
            aria-label={`Export CSV for ${chart.title}`}
            title="Export CSV"
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Filter input for categorical / period slices */}
      {chart.chartType !== 'scatter' && chart.data.length > 3 && (
        <div className="flex items-center justify-between gap-3">
          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder={`Filter ${chart.xKey.replace(/_/g, ' ')}...`}
            aria-label={`Filter ${chart.title}`}
            className="w-48 text-xs px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
          />
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Showing {filteredData.length} of {chart.data.length} points
          </span>
        </div>
      )}

      {/* Chart Canvas */}
      <div className="h-64 w-full">
        {filteredData.length === 0 ? (
          <div className="h-full flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
            No matching data points for this filter.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            {chartType === 'bar' ? (
              <BarChart data={filteredData} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis
                  dataKey={chart.xKey}
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={{ stroke: gridColor }}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={formatAxisNumber}
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={52}
                />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey={chart.yKey} name={chart.yLabel} fill="#4F46E5" radius={[4, 4, 0, 0]} />
              </BarChart>
            ) : chartType === 'line' ? (
              <LineChart data={filteredData} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis
                  dataKey={chart.xKey}
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={{ stroke: gridColor }}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={formatAxisNumber}
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={52}
                />
                <Tooltip contentStyle={tooltipStyle} />
                <Line
                  type="monotone"
                  dataKey={chart.yKey}
                  name={chart.yLabel}
                  stroke="#4F46E5"
                  strokeWidth={2}
                  dot={{ r: 3, fill: '#4F46E5' }}
                  activeDot={{ r: 5 }}
                />
              </LineChart>
            ) : chartType === 'area' ? (
              <AreaChart data={filteredData} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                <defs>
                  <linearGradient id={`grad-${chart.id}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#4F46E5" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#4F46E5" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                <XAxis
                  dataKey={chart.xKey}
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={{ stroke: gridColor }}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={formatAxisNumber}
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={52}
                />
                <Tooltip contentStyle={tooltipStyle} />
                <Area
                  type="monotone"
                  dataKey={chart.yKey}
                  name={chart.yLabel}
                  stroke="#4F46E5"
                  strokeWidth={2}
                  fill={`url(#grad-${chart.id})`}
                />
              </AreaChart>
            ) : chartType === 'pie' ? (
              <PieChart>
                <Tooltip contentStyle={tooltipStyle} />
                <Pie
                  data={filteredData.slice(0, 8)}
                  dataKey={chart.yKey}
                  nameKey={chart.xKey}
                  cx="50%"
                  cy="50%"
                  innerRadius={54}
                  outerRadius={88}
                  paddingAngle={2}
                >
                  {filteredData.slice(0, 8).map((_, idx) => (
                    <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
              </PieChart>
            ) : (
              <ScatterChart margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                <XAxis
                  dataKey={chart.xKey}
                  name={chart.xKey}
                  type={typeof filteredData[0]?.[chart.xKey] === 'number' ? 'number' : 'category'}
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={{ stroke: gridColor }}
                />
                <YAxis
                  dataKey={chart.yKey}
                  name={chart.yLabel}
                  type="number"
                  tickFormatter={formatAxisNumber}
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={false}
                  width={52}
                />
                <Tooltip contentStyle={tooltipStyle} cursor={{ strokeDasharray: '3 3' }} />
                <Scatter name={chart.yLabel} data={filteredData} fill="#4F46E5" fillOpacity={0.75} />
              </ScatterChart>
            )}
          </ResponsiveContainer>
        )}
      </div>

      {/* Pie legend */}
      {chartType === 'pie' && filteredData.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400">
          {filteredData.slice(0, 8).map((item, idx) => (
            <div key={idx} className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-xs shrink-0"
                style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
              />
              <span className="truncate max-w-[120px]">{String(item[chart.xKey])}</span>
              <span className="font-mono tabular-nums text-slate-500">
                {Number(item[chart.yKey]).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Rationale & optional SQL inspection */}
      <div className="pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400">
        {chart.rationale}
      </div>

      {showSql && (
        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Underlying SQL Query
            </span>
            {onOpenInSql && (
              <button
                type="button"
                onClick={() => onOpenInSql(chart.sql)}
                className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
              >
                Open in SQL Builder
              </button>
            )}
          </div>
          <pre className="text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto whitespace-pre-wrap">
            {chart.sql}
          </pre>
        </div>
      )}
    </section>
  );
}
