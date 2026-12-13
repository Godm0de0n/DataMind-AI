import { useState } from 'react';
import { ArrowRight, RefreshCw, Upload, AlertTriangle, CheckCircle2, Info, Trash2, RotateCcw } from 'lucide-react';
import type { DashboardChartSpec, NavigationView, ProjectState } from '../types/analytics';
import { InteractiveChartCard } from '../components/charts/InteractiveChartCard';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { formatBytes } from '../services/api';

interface OverviewPageProps {
  project: ProjectState;
  charts: DashboardChartSpec[];
  darkMode: boolean;
  onNavigate: (view: NavigationView) => void;
  onOpenSql: (sql: string) => void;
  onGenerateInsights: () => Promise<void>;
  onDeleteSampleDatasets: () => Promise<void>;
  onReloadSample: () => Promise<void>;
}

export function OverviewPage({
  project,
  charts,
  darkMode,
  onNavigate,
  onOpenSql,
  onGenerateInsights,
  onDeleteSampleDatasets,
  onReloadSample,
}: OverviewPageProps) {
  const [refreshingInsights, setRefreshingInsights] = useState(false);
  const [confirmDeleteSampleOpen, setConfirmDeleteSampleOpen] = useState(false);
  const [deletingSample, setDeletingSample] = useState(false);
  const [reloadingSample, setReloadingSample] = useState(false);

  const sampleDatasetsCount = project.datasets.filter((d) => d.isDemo).length;
  const totalDatasets = project.datasets.length;
  const totalRecords = project.datasets.reduce((sum, d) => sum + d.rowCount, 0);
  const totalColumns = project.datasets.reduce((sum, d) => sum + d.columnCount, 0);
  const totalMissing = project.datasets.reduce((sum, d) => sum + d.missingValuesCount, 0);
  const activeRelationships = project.relationships.filter((r) => r.status !== 'rejected').length;
  const avgQualityScore =
    totalDatasets > 0
      ? Math.round(project.datasets.reduce((s, d) => s + d.qualityScore, 0) / totalDatasets)
      : 0;
  const readyCount = project.datasets.filter((d) => d.status === 'ready').length;

  const handleRefreshInsights = async () => {
    setRefreshingInsights(true);
    try {
      await onGenerateInsights();
    } finally {
      setRefreshingInsights(false);
    }
  };

  if (totalDatasets === 0) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center max-w-2xl mx-auto mt-8">
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100 text-balance">
          Upload your datasets to start analyzing
        </h1>
        <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-lg mx-auto">
          Drop CSV, Parquet, JSON, XML, or Excel files into this session workspace. DataMind AI will
          profile schemas, detect relationships, build interactive visualizations, and prepare your
          SQL engine. Nothing is saved after your session ends.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('datasets')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium transition-colors"
          >
            <Upload className="w-4 h-4" />
            Upload Data Files
          </button>
          <button
            type="button"
            disabled={reloadingSample}
            onClick={async () => {
              setReloadingSample(true);
              try {
                await onReloadSample();
              } finally {
                setReloadingSample(false);
              }
            }}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium transition-colors disabled:opacity-50"
          >
            <RotateCcw className="w-4 h-4" />
            {reloadingSample ? 'Loading Sample...' : 'Load Sample Data'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
            {project.name}
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {project.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {sampleDatasetsCount > 0 && (
            <button
              type="button"
              disabled={deletingSample}
              onClick={() => setConfirmDeleteSampleOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{deletingSample ? 'Deleting...' : 'Delete Sample Data'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('chat')}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            Ask AI Data Chat
          </button>
          <button
            type="button"
            onClick={() => onNavigate('sql')}
            className="px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-sm font-medium transition-colors whitespace-nowrap"
          >
            Open SQL Builder
          </button>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-4">
        <KpiMetric label="Datasets" value={String(totalDatasets)} sub={`${readyCount}/${totalDatasets} ready`} />
        <KpiMetric label="Total Records" value={totalRecords.toLocaleString()} sub="Indexed in SQL engine" />
        <KpiMetric label="Total Columns" value={totalColumns.toLocaleString()} sub="Typed & profiled" />
        <KpiMetric
          label="Missing Values"
          value={totalMissing.toLocaleString()}
          sub={totalRecords > 0 ? `${((totalMissing / Math.max(1, totalRecords * (totalColumns / Math.max(1, totalDatasets)))) * 100).toFixed(2)}% sparsity` : '0%'}
        />
        <KpiMetric
          label="Relationships"
          value={String(activeRelationships)}
          sub="Detected across tables"
        />
        <KpiMetric
          label="Data Quality Score"
          value={`${avgQualityScore}/100`}
          sub={avgQualityScore >= 90 ? 'Healthy schema' : 'Review quality issues'}
          accent={avgQualityScore >= 90 ? 'positive' : 'warning'}
        />
      </div>

      {/* Auto-Generated Interactive Visualizations */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              Automated Visualizations
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Generated from real SQL aggregations based on detected temporal, categorical, and numeric columns.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {charts.map((chart) => (
            <InteractiveChartCard
              key={chart.id}
              chart={chart}
              darkMode={darkMode}
              onOpenInSql={onOpenSql}
            />
          ))}
        </div>
      </div>

      {/* AI-Generated Insights Section */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              AI-Generated Insights
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Patterns, trends, outliers, correlations, and quality observations grounded in profiled data.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleRefreshInsights}
              disabled={refreshingInsights}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingInsights ? 'animate-spin' : ''}`} />
              <span>{refreshingInsights ? 'Analyzing with Gemini...' : 'Generate Gemini Insights'}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('insights')}
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {project.insights.slice(0, 6).map((insight) => {
            const SeverityIcon =
              insight.severity === 'warning' || insight.severity === 'critical'
                ? AlertTriangle
                : insight.severity === 'positive'
                ? CheckCircle2
                : Info;
            const iconColor =
              insight.severity === 'critical'
                ? 'text-red-600 dark:text-red-400'
                : insight.severity === 'warning'
                ? 'text-amber-600 dark:text-amber-400'
                : insight.severity === 'positive'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-indigo-600 dark:text-indigo-400';

            return (
              <article
                key={insight.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-3"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 mb-2">
                    <span className="inline-flex items-center gap-1.5 font-medium capitalize text-slate-700 dark:text-slate-300">
                      <SeverityIcon className={`w-3.5 h-3.5 ${iconColor}`} />
                      {insight.category}
                    </span>
                    <span>{insight.origin === 'gemini' ? 'Gemini AI' : 'Statistical Profile'}</span>
                  </div>

                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    {insight.title}
                  </h3>

                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {insight.userEditedSummary || insight.summary}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 space-y-1.5 text-xs">
                  {insight.metricValue && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">{insight.metricLabel}</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {insight.metricValue}
                      </span>
                    </div>
                  )}
                  <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Derived via:</span>{' '}
                    {insight.derivation}
                  </p>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Dataset Processing & Health Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Loaded Datasets Status
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Queryable in {project.engineInfo.dialect}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('datasets')}
            className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            Manage datasets
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-2.5 px-5 font-medium">Table Name</th>
                <th className="py-2.5 px-4 font-medium">Format</th>
                <th className="py-2.5 px-4 font-medium text-right">Records</th>
                <th className="py-2.5 px-4 font-medium text-right">Columns</th>
                <th className="py-2.5 px-4 font-medium text-right">Missing</th>
                <th className="py-2.5 px-4 font-medium text-right">Quality</th>
                <th className="py-2.5 px-5 font-medium text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {project.datasets.map((ds) => (
                <tr key={ds.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors">
                  <td className="py-3 px-5">
                    <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {ds.tableName}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {ds.originalFileName} · {formatBytes(ds.sizeBytes)}
                      {ds.isDemo ? ' · Sample' : ''}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs uppercase font-mono text-slate-600 dark:text-slate-400">
                    {ds.format}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {ds.rowCount.toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                    {ds.columnCount}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    {ds.missingValuesCount.toLocaleString()}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-medium">
                    <span
                      className={
                        ds.qualityScore >= 90
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : ds.qualityScore >= 75
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-red-700 dark:text-red-400'
                      }
                    >
                      {ds.qualityScore}/100
                    </span>
                  </td>
                  <td className="py-3 px-5 text-right text-xs font-medium text-emerald-700 dark:text-emerald-400 capitalize">
                    {ds.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <ConfirmDialog
        open={confirmDeleteSampleOpen}
        title={`Delete all ${sampleDatasetsCount} sample datasets?`}
        description="This immediately removes all preloaded sample tables, sample relationships, and sample queries from this session workspace so you can start clean with your own data."
        confirmLabel="Delete Sample Data"
        destructive
        onCancel={() => setConfirmDeleteSampleOpen(false)}
        onConfirm={async () => {
          setConfirmDeleteSampleOpen(false);
          setDeletingSample(true);
          try {
            await onDeleteSampleDatasets();
          } finally {
            setDeletingSample(false);
          }
        }}
      />
    </div>
  );
}

function KpiMetric({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub: string;
  accent?: 'positive' | 'warning';
}) {
  const valColor =
    accent === 'positive'
      ? 'text-emerald-700 dark:text-emerald-400'
      : accent === 'warning'
      ? 'text-amber-700 dark:text-amber-400'
      : 'text-slate-900 dark:text-slate-100';

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`mt-1.5 text-2xl font-bold font-mono tabular-nums tracking-tight ${valColor}`}>
        {value}
      </div>
      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">{sub}</div>
    </div>
  );
}
