import { useState } from 'react';
import { RefreshCw, AlertTriangle, CheckCircle2, Info, PenLine } from 'lucide-react';
import type { InsightCategory, NavigationView, ProjectState } from '../types/analytics';

interface InsightsPageProps {
  project: ProjectState;
  onGenerateInsights: () => Promise<void>;
  onNavigate: (view: NavigationView) => void;
}

const CATEGORIES: { id: 'all' | InsightCategory; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'business', label: 'Business' },
  { id: 'trend', label: 'Trends' },
  { id: 'pattern', label: 'Patterns' },
  { id: 'outlier', label: 'Outliers' },
  { id: 'correlation', label: 'Correlations' },
  { id: 'anomaly', label: 'Anomalies' },
  { id: 'quality', label: 'Quality' },
];

export function InsightsPage({ project, onGenerateInsights, onNavigate }: InsightsPageProps) {
  const [category, setCategory] = useState<'all' | InsightCategory>('all');
  const [generating, setGenerating] = useState(false);

  const filtered = project.insights.filter((i) =>
    category === 'all' ? true : i.category === category
  );

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      await onGenerateInsights();
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            AI Insights
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Every insight is derived from real SQL aggregates and statistical dataset profiles,
            with transparent lineage back to tables and columns.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('review')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <PenLine className="w-3.5 h-3.5" />
            Refine Insights
          </button>

          <button
            type="button"
            disabled={generating || project.datasets.length === 0}
            onClick={handleGenerate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-xs font-medium disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
            <span>{generating ? 'Synthesizing with Gemini...' : 'Generate Deep Gemini Insights'}</span>
          </button>
        </div>
      </div>

      {/* Category Filter */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80">
        {CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setCategory(cat.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              category === cat.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          No insights in this category yet. Click &ldquo;Generate Deep Gemini Insights&rdquo; to analyze your tables.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filtered.map((item) => {
            const Icon =
              item.severity === 'critical' || item.severity === 'warning'
                ? AlertTriangle
                : item.severity === 'positive'
                ? CheckCircle2
                : Info;
            const iconColor =
              item.severity === 'critical'
                ? 'text-red-600 dark:text-red-400'
                : item.severity === 'warning'
                ? 'text-amber-600 dark:text-amber-400'
                : item.severity === 'positive'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-indigo-600 dark:text-indigo-400';

            return (
              <article
                key={item.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5 font-medium capitalize text-slate-700 dark:text-slate-300">
                      <Icon className={`w-4 h-4 ${iconColor}`} />
                      {item.category}
                    </span>
                    <span>
                      {item.origin === 'gemini' ? 'Gemini AI' : 'Local Profile'}
                      {item.userEditedSummary ? ' · User Edited' : ''}
                    </span>
                  </div>

                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    {item.title}
                  </h2>

                  <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {item.userEditedSummary || item.summary}
                  </p>
                </div>

                <div className="pt-3.5 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
                  {item.metricValue && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 dark:text-slate-400">{item.metricLabel}</span>
                      <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {item.metricValue}
                      </span>
                    </div>
                  )}
                  <div className="text-slate-500 dark:text-slate-400 leading-relaxed">
                    <span className="font-medium text-slate-700 dark:text-slate-300">How it was derived:</span>{' '}
                    {item.derivation}
                  </div>
                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Sources: {item.datasetsUsed.join(', ')}
                    {item.columnsUsed.length > 0 ? ` (${item.columnsUsed.join(', ')})` : ''}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
