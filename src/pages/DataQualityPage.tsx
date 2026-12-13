import { useState } from 'react';
import {
  AlertTriangle,
  Download,
  Eye,
  Sparkles,
  X,
  Code2,
} from 'lucide-react';
import type { DataQualityIssue, ProjectState } from '../types/analytics';
import { api, downloadJsonFile } from '../services/api';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';

interface DataQualityPageProps {
  project: ProjectState;
  qualityIssues: DataQualityIssue[];
  onOpenInSql: (sql: string) => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}

export function DataQualityPage({
  project,
  qualityIssues,
  onOpenInSql,
  onToast,
}: DataQualityPageProps) {
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('all');
  const [inspectIssue, setInspectIssue] = useState<DataQualityIssue | null>(null);
  const [loadingRecs, setLoadingRecs] = useState(false);
  const [aiRecs, setAiRecs] = useState<{
    executiveSummary: string;
    prioritizedActions: {
      title: string;
      tableName: string;
      impact: 'high' | 'medium' | 'low';
      action: string;
      sqlPreview: string;
    }[];
  } | null>(null);
  const [confirmSqlPreview, setConfirmSqlPreview] = useState<{
    title: string;
    sql: string;
  } | null>(null);

  const severityRank: Record<'high' | 'medium' | 'low', number> = { high: 0, medium: 1, low: 2 };
  const filteredIssues = qualityIssues
    .filter((i) => (selectedDatasetId === 'all' ? true : i.datasetId === selectedDatasetId))
    .sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || b.affectedCount - a.affectedCount);

  const overallScore =
    project.datasets.length > 0
      ? Math.round(project.datasets.reduce((s, d) => s + d.qualityScore, 0) / project.datasets.length)
      : 100;
  const totalMissing = project.datasets.reduce((s, d) => s + d.missingValuesCount, 0);
  const totalDuplicates = project.datasets.reduce((s, d) => s + d.duplicateRowsCount, 0);
  const totalOutliers = project.datasets.reduce(
    (s, d) => s + d.columns.reduce((cs, c) => cs + c.outlierCount, 0),
    0
  );

  const handleGetRecommendations = async () => {
    setLoadingRecs(true);
    try {
      const res = await api.getQualityRecommendations(project.id);
      setAiRecs(res.recommendations);
      onToast('success', 'AI quality recommendations ready');
    } catch (err) {
      onToast(
        'error',
        'Could not generate recommendations',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setLoadingRecs(false);
    }
  };

  const handleDownloadReport = () => {
    downloadJsonFile(`${project.name.toLowerCase().replace(/\s+/g, '_')}_quality_report.json`, {
      project: project.name,
      generatedAt: new Date().toISOString(),
      overallScore,
      totalMissing,
      totalDuplicates,
      totalOutliers,
      datasets: project.datasets.map((d) => ({
        tableName: d.tableName,
        rowCount: d.rowCount,
        qualityScore: d.qualityScore,
        missingValuesCount: d.missingValuesCount,
        duplicateRowsCount: d.duplicateRowsCount,
        duplicateColumns: d.duplicateColumns,
        columns: d.columns.map((c) => ({
          name: c.name,
          type: c.userCorrectedType ?? c.originalType,
          qualityScore: c.qualityScore,
          missingCount: c.missingCount,
          missingPct: c.missingPct,
          outlierCount: c.outlierCount,
          invalidFormatCount: c.invalidFormatCount,
          suspiciousValueCount: c.suspiciousValueCount,
          isHighCardinality: c.isHighCardinality,
        })),
      })),
      issues: qualityIssues,
    });
    onToast('success', 'Data quality report downloaded');
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Data Quality & Profiling
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Automated audit of missing values, duplicate rows, outliers, format violations, and
            high-cardinality fields. Original data is never modified automatically.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={loadingRecs || project.datasets.length === 0}
            onClick={handleGetRecommendations}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-xs font-medium disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{loadingRecs ? 'Analyzing with Gemini...' : 'AI Quality Recommendations'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadReport}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Download className="w-3.5 h-3.5" />
            Download Report
          </button>
        </div>
      </div>

      {/* Quality Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Overall Quality Score</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {overallScore}/100
          </div>
          <div className="mt-1 text-xs text-slate-500">Across {project.datasets.length} tables</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Missing Cells</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {totalMissing.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">Null or empty values</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Duplicate Records</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {totalDuplicates.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">Exact row matches</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Statistical Outliers</div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {totalOutliers.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500">&gt;2.5× IQR deviations</div>
        </div>
      </div>

      {/* Gemini Recommendations Panel */}
      {aiRecs && (
        <section className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Gemini Data Hygiene Recommendations
              </h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {aiRecs.executiveSummary}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAiRecs(null)}
              aria-label="Close recommendations"
              className="p-1 text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {aiRecs.prioritizedActions.map((act, idx) => (
              <div
                key={idx}
                className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-400">
                    {act.tableName}
                  </span>
                  <span className="capitalize font-medium text-slate-500">
                    Impact: {act.impact}
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {act.title}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {act.action}
                </p>
                {act.sqlPreview && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmSqlPreview({ title: act.title, sql: act.sqlPreview })
                    }
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline pt-1"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    Inspect Diagnostic SQL
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Dataset Filter */}
      <div className="flex items-center gap-2 flex-wrap">
        <label htmlFor="quality-table-filter" className="text-xs font-medium text-slate-600 dark:text-slate-400">
          Filter by Dataset:
        </label>
        <select
          id="quality-table-filter"
          value={selectedDatasetId}
          onChange={(e) => setSelectedDatasetId(e.target.value)}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200"
        >
          <option value="all">All Datasets ({qualityIssues.length} findings)</option>
          {project.datasets.map((ds) => (
            <option key={ds.id} value={ds.id}>
              {ds.tableName} (Score: {ds.qualityScore}/100)
            </option>
          ))}
        </select>
      </div>

      {/* Detected Quality Issues List */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Detected Quality Findings ({filteredIssues.length})
          </h2>
        </div>

        {filteredIssues.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No data quality anomalies detected for this selection.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredIssues.map((issue) => {
              const sevColor =
                issue.severity === 'high'
                  ? 'text-red-600 dark:text-red-400'
                  : issue.severity === 'medium'
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-600 dark:text-slate-400';

              return (
                <div
                  key={issue.id}
                  className="p-5 flex flex-wrap items-start justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                >
                  <div className="space-y-1.5 max-w-3xl">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`inline-flex items-center gap-1 font-semibold capitalize ${sevColor}`}>
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {issue.severity} severity
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {issue.tableName}
                        {issue.columnName ? `.${issue.columnName}` : ''}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="capitalize text-slate-500">
                        {issue.issueType.replace(/_/g, ' ')}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {issue.affectedCount} affected ({issue.affectedPct}%)
                      </span>
                    </div>

                    <p className="text-sm text-slate-800 dark:text-slate-200">{issue.description}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Recommendation:</span>{' '}
                      {issue.recommendation}
                    </p>
                  </div>

                  {issue.sampleRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setInspectIssue(issue)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Inspect Records ({issue.sampleRows.length})
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Column-Level Quality Matrix */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Column-Level Quality Metrics
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-5 font-medium">Table / Column</th>
                <th className="py-2.5 px-4 font-medium">Type</th>
                <th className="py-2.5 px-4 font-medium text-right">Completeness</th>
                <th className="py-2.5 px-4 font-medium text-right">Unique</th>
                <th className="py-2.5 px-4 font-medium text-right">Outliers</th>
                <th className="py-2.5 px-4 font-medium text-right">Invalid Format</th>
                <th className="py-2.5 px-5 font-medium text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {project.datasets
                .filter((d) => selectedDatasetId === 'all' || d.id === selectedDatasetId)
                .flatMap((ds) =>
                  ds.columns.map((col) => (
                    <tr key={`${ds.id}-${col.name}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                      <td className="py-2.5 px-5 font-mono text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        <span className="text-slate-400">{ds.tableName}.</span>
                        <span className="font-semibold">{col.name}</span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-500">
                        {col.userCorrectedType ?? col.originalType}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {(100 - col.missingPct).toFixed(1)}%
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {col.uniqueCount.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {col.outlierCount}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {col.invalidFormatCount + col.suspiciousValueCount}
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums font-semibold">
                        <span
                          className={
                            col.qualityScore >= 90
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : col.qualityScore >= 75
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {col.qualityScore}/100
                        </span>
                      </td>
                    </tr>
                  ))
                )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Problematic Records Inspector Modal */}
      {inspectIssue && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspect-records-title"
        >
          <div className="w-full max-w-4xl max-h-[80vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div>
                <h2 id="inspect-records-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Problematic Records — {inspectIssue.tableName}
                  {inspectIssue.columnName ? `.${inspectIssue.columnName}` : ''}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">{inspectIssue.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectIssue(null)}
                aria-label="Close record inspector"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-auto flex-1">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    {Object.keys(inspectIssue.sampleRows[0] ?? {}).map((k) => (
                      <th
                        key={k}
                        className={`py-2.5 px-3.5 font-mono font-medium whitespace-nowrap ${
                          k === inspectIssue.columnName
                            ? 'text-red-700 dark:text-red-400 bg-red-50/70 dark:bg-red-950/30'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {inspectIssue.sampleRows.map((row, idx) => (
                    <tr key={idx}>
                      {Object.keys(inspectIssue.sampleRows[0] ?? {}).map((k) => (
                        <td
                          key={k}
                          className={`py-2 px-3.5 font-mono tabular-nums whitespace-nowrap ${
                            k === inspectIssue.columnName
                              ? 'bg-red-50/40 dark:bg-red-950/20 font-semibold text-red-700 dark:text-red-300'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {row[k] === null || row[k] === undefined ? 'null' : String(row[k])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmSqlPreview)}
        title="Open diagnostic SQL in SQL Builder?"
        description={`This will open a read-only diagnostic query for "${confirmSqlPreview?.title}". Your original dataset will remain unmodified.`}
        confirmLabel="Open in SQL Builder"
        onCancel={() => setConfirmSqlPreview(null)}
        onConfirm={() => {
          if (confirmSqlPreview) {
            const q = confirmSqlPreview.sql;
            setConfirmSqlPreview(null);
            onOpenInSql(q);
          }
        }}
      />
    </div>
  );
}
