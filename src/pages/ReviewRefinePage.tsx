import { useState } from 'react';
import { Sparkles, Save, History, CheckCircle2 } from 'lucide-react';
import type { InferredColumnType, ProjectState } from '../types/analytics';
import { api } from '../services/api';

interface ReviewRefinePageProps {
  project: ProjectState;
  onProjectUpdated: (project: ProjectState) => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}

const COLUMN_TYPES: InferredColumnType[] = [
  'string',
  'integer',
  'float',
  'boolean',
  'date',
  'datetime',
  'email',
  'id',
];

export function ReviewRefinePage({
  project,
  onProjectUpdated,
  onToast,
}: ReviewRefinePageProps) {
  const [activeTab, setActiveTab] = useState<'datasets' | 'columns' | 'relationships' | 'insights' | 'history'>('columns');
  const [selectedDatasetId, setSelectedDatasetId] = useState(project.datasets[0]?.id ?? '');
  const [teachPrompt, setTeachPrompt] = useState('');
  const [teaching, setTeaching] = useState(false);
  const [teachSummary, setTeachSummary] = useState<string | null>(null);

  // Local draft buffers keyed by entity id
  const [datasetDrafts, setDatasetDrafts] = useState<Record<string, { desc: string; notes: string }>>({});
  const [colDrafts, setColDrafts] = useState<
    Record<string, { desc: string; term: string; type: InferredColumnType; notes: string }>
  >({});
  const [relDrafts, setRelDrafts] = useState<Record<string, { desc: string; notes: string }>>({});
  const [insightDrafts, setInsightDrafts] = useState<Record<string, { summary: string; notes: string }>>({});

  const selectedDataset =
    project.datasets.find((d) => d.id === selectedDatasetId) ?? project.datasets[0] ?? null;

  const handleTeachGemini = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teachPrompt.trim() || teaching) return;
    setTeaching(true);
    setTeachSummary(null);
    try {
      const res = await api.teachGeminiCorrection(project.id, teachPrompt.trim());
      onProjectUpdated(res.project);
      setTeachSummary(
        `${res.summary} (${res.appliedCount} metadata update${res.appliedCount === 1 ? '' : 's'} applied — future SQL and chat prompts will use this correction).`
      );
      setTeachPrompt('');
      onToast('success', 'Correction learned by Gemini', res.summary);
    } catch (err) {
      onToast(
        'error',
        'Could not apply correction',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setTeaching(false);
    }
  };

  const saveDataset = async (dsId: string) => {
    const ds = project.datasets.find((d) => d.id === dsId);
    if (!ds) return;
    const draft = datasetDrafts[dsId] ?? {
      desc: ds.userDescription ?? ds.aiDescription ?? '',
      notes: ds.notes ?? '',
    };
    try {
      const res = await api.updateDatasetMetadata(project.id, dsId, {
        userDescription: draft.desc,
        notes: draft.notes,
      });
      onProjectUpdated(res.project);
      onToast('success', `Saved metadata for ${ds.tableName}`);
    } catch (err) {
      onToast('error', 'Save failed', err instanceof Error ? err.message : undefined);
    }
  };

  const saveColumn = async (dsId: string, colName: string) => {
    const ds = project.datasets.find((d) => d.id === dsId);
    const col = ds?.columns.find((c) => c.name === colName);
    if (!ds || !col) return;
    const key = `${dsId}.${colName}`;
    const draft = colDrafts[key] ?? {
      desc: col.userDescription ?? col.aiDescription ?? '',
      term: col.dataDictionaryTerm ?? '',
      type: col.userCorrectedType ?? col.aiInferredType ?? col.originalType,
      notes: col.notes ?? '',
    };
    try {
      const res = await api.updateColumnMetadata(project.id, dsId, colName, {
        userDescription: draft.desc,
        userCorrectedType: draft.type,
        dataDictionaryTerm: draft.term,
        notes: draft.notes,
      });
      onProjectUpdated(res.project);
      onToast('success', `Saved metadata for ${ds.tableName}.${colName}`);
    } catch (err) {
      onToast('error', 'Save failed', err instanceof Error ? err.message : undefined);
    }
  };

  const saveRelationship = async (relId: string) => {
    const rel = project.relationships.find((r) => r.id === relId);
    if (!rel) return;
    const draft = relDrafts[relId] ?? {
      desc: rel.userExplanation ?? rel.aiExplanation,
      notes: rel.notes ?? '',
    };
    try {
      const res = await api.updateRelationship(project.id, relId, {
        userExplanation: draft.desc,
        notes: draft.notes,
      });
      onProjectUpdated({ ...project, relationships: res.relationships });
      onToast('success', 'Relationship description saved');
    } catch (err) {
      onToast('error', 'Save failed', err instanceof Error ? err.message : undefined);
    }
  };

  const saveInsight = async (insightId: string) => {
    const ins = project.insights.find((i) => i.id === insightId);
    if (!ins) return;
    const draft = insightDrafts[insightId] ?? {
      summary: ins.userEditedSummary ?? ins.summary,
      notes: ins.notes ?? '',
    };
    try {
      const res = await api.updateInsight(project.id, insightId, {
        userEditedSummary: draft.summary,
        notes: draft.notes,
      });
      onProjectUpdated({ ...project, insights: res.insights });
      onToast('success', 'Insight summary updated');
    } catch (err) {
      onToast('error', 'Save failed', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Review & Refine Studio
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Validate and refine AI-generated descriptions, data types, data dictionary terms,
          relationships, and insights. Original uploaded data is preserved untouched while your
          corrections guide all future Gemini reasoning.
        </p>
      </div>

      {/* Teach Gemini Natural-Language Correction Bar */}
      <form
        onSubmit={handleTeachGemini}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
      >
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Teach Gemini a Correction
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Tell Gemini in plain language if a column, type, or relationship was misinterpreted
            (e.g., &ldquo;In orders, total_amount is net revenue in USD after discounts&rdquo;).
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={teachPrompt}
            onChange={(e) => setTeachPrompt(e.target.value)}
            placeholder='e.g., "In customers, lifetime_tier reflects annual enterprise SLA tier, not spend."'
            aria-label="Tell Gemini a metadata correction"
            className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={teaching || !teachPrompt.trim() || project.datasets.length === 0}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-sm font-medium disabled:opacity-50 whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4" />
            <span>{teaching ? 'Applying...' : 'Apply Correction'}</span>
          </button>
        </div>

        {teachSummary && (
          <div className="flex items-start gap-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{teachSummary}</span>
          </div>
        )}
      </form>

      {/* Studio Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80">
        {(
          [
            { id: 'columns', label: 'Columns & Data Dictionary' },
            { id: 'datasets', label: `Datasets (${project.datasets.length})` },
            { id: 'relationships', label: `Relationships (${project.relationships.length})` },
            { id: 'insights', label: `Insights (${project.insights.length})` },
            { id: 'history', label: `Correction Log (${project.correctionLogs.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab: Columns & Data Dictionary */}
      {activeTab === 'columns' && (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <label htmlFor="refine-dataset-select" className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Dataset:
            </label>
            <select
              id="refine-dataset-select"
              value={selectedDataset?.id ?? ''}
              onChange={(e) => setSelectedDatasetId(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono font-medium"
            >
              {project.datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.tableName} ({d.columns.length} columns)
                </option>
              ))}
            </select>
          </div>

          {selectedDataset && (
            <div className="space-y-3">
              {selectedDataset.columns.map((col) => {
                const key = `${selectedDataset.id}.${col.name}`;
                const draft = colDrafts[key] ?? {
                  desc: col.userDescription ?? col.aiDescription ?? '',
                  term: col.dataDictionaryTerm ?? '',
                  type: col.userCorrectedType ?? col.aiInferredType ?? col.originalType,
                  notes: col.notes ?? '',
                };

                return (
                  <div
                    key={col.name}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                          {col.name}
                        </span>
                        <span className="text-slate-500">
                          Original type: <span className="font-mono">{col.originalType}</span>
                        </span>
                        {col.userCorrectedType && (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                            · User-corrected: {col.userCorrectedType}
                          </span>
                        )}
                        {col.userDescription && (
                          <span className="text-indigo-700 dark:text-indigo-400 font-medium">
                            · Verified metadata
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => saveColumn(selectedDataset.id, col.name)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Save
                      </button>
                    </div>

                    {col.aiDescription && col.userDescription && col.aiDescription !== col.userDescription && (
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium">Original AI description:</span> {col.aiDescription}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                      <div className="md:col-span-3">
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          Active Data Type
                        </label>
                        <select
                          aria-label={`Data type for ${col.name}`}
                          value={draft.type}
                          onChange={(e) =>
                            setColDrafts((prev) => ({
                              ...prev,
                              [key]: { ...draft, type: e.target.value as InferredColumnType },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono"
                        >
                          {COLUMN_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="md:col-span-3">
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          Data Dictionary Term
                        </label>
                        <input
                          type="text"
                          value={draft.term}
                          onChange={(e) =>
                            setColDrafts((prev) => ({
                              ...prev,
                              [key]: { ...draft, term: e.target.value },
                            }))
                          }
                          placeholder="e.g., Net Order Revenue"
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                        />
                      </div>

                      <div className="md:col-span-6">
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          Business Description (Editable)
                        </label>
                        <input
                          type="text"
                          aria-label={`Description for ${col.name}`}
                          value={draft.desc}
                          onChange={(e) =>
                            setColDrafts((prev) => ({
                              ...prev,
                              [key]: { ...draft, desc: e.target.value },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                        />
                      </div>

                      <div className="md:col-span-12">
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          Analyst Notes & Caveats
                        </label>
                        <input
                          type="text"
                          value={draft.notes}
                          onChange={(e) =>
                            setColDrafts((prev) => ({
                              ...prev,
                              [key]: { ...draft, notes: e.target.value },
                            }))
                          }
                          placeholder="Add governance notes, edge cases, or calculation rules..."
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab: Datasets */}
      {activeTab === 'datasets' && (
        <div className="space-y-4">
          {project.datasets.map((ds) => {
            const draft = datasetDrafts[ds.id] ?? {
              desc: ds.userDescription ?? ds.aiDescription ?? '',
              notes: ds.notes ?? '',
            };
            return (
              <div
                key={ds.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {ds.tableName}
                    </h2>
                    <div className="text-xs text-slate-500">
                      Original file: {ds.originalFileName} ·{' '}
                      {ds.userDescription ? 'User-corrected' : 'AI-generated'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => saveDataset(ds.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save
                  </button>
                </div>

                {ds.aiDescription && ds.userDescription && (
                  <p className="text-xs text-slate-500">
                    <span className="font-medium">Original AI summary:</span> {ds.aiDescription}
                  </p>
                )}

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Dataset Description
                    </label>
                    <textarea
                      rows={2}
                      value={draft.desc}
                      onChange={(e) =>
                        setDatasetDrafts((prev) => ({
                          ...prev,
                          [ds.id]: { ...draft, desc: e.target.value },
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Notes & Comments
                    </label>
                    <input
                      type="text"
                      value={draft.notes}
                      onChange={(e) =>
                        setDatasetDrafts((prev) => ({
                          ...prev,
                          [ds.id]: { ...draft, notes: e.target.value },
                        }))
                      }
                      placeholder="Add team comments or refresh cadence notes..."
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Tab: Relationships */}
      {activeTab === 'relationships' && (
        <div className="space-y-4">
          {project.relationships.map((rel) => {
            const draft = relDrafts[rel.id] ?? {
              desc: rel.userExplanation ?? rel.aiExplanation,
              notes: rel.notes ?? '',
            };
            return (
              <div
                key={rel.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {rel.sourceTable}.{rel.sourceColumn} → {rel.targetTable}.{rel.targetColumn}
                    </h2>
                    <div className="text-xs text-slate-500 capitalize">
                      {rel.cardinality} · Status: {rel.status} · Overlap {rel.evidence.overlapPct}%
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => saveRelationship(rel.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save
                  </button>
                </div>

                <textarea
                  rows={2}
                  value={draft.desc}
                  onChange={(e) =>
                    setRelDrafts((prev) => ({
                      ...prev,
                      [rel.id]: { ...draft, desc: e.target.value },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  value={draft.notes}
                  onChange={(e) =>
                    setRelDrafts((prev) => ({
                      ...prev,
                      [rel.id]: { ...draft, notes: e.target.value },
                    }))
                  }
                  placeholder="Relationship notes or join conditions..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Tab: Insights */}
      {activeTab === 'insights' && (
        <div className="space-y-4">
          {project.insights.map((ins) => {
            const draft = insightDrafts[ins.id] ?? {
              summary: ins.userEditedSummary ?? ins.summary,
              notes: ins.notes ?? '',
            };
            return (
              <div
                key={ins.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {ins.title}
                    </h2>
                    <div className="text-xs text-slate-500 capitalize">
                      {ins.category} · {ins.userEditedSummary ? 'User-refined' : 'AI/Profile generated'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => saveInsight(ins.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={draft.summary}
                  onChange={(e) =>
                    setInsightDrafts((prev) => ({
                      ...prev,
                      [ins.id]: { ...draft, summary: e.target.value },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  value={draft.notes}
                  onChange={(e) =>
                    setInsightDrafts((prev) => ({
                      ...prev,
                      [ins.id]: { ...draft, notes: e.target.value },
                    }))
                  }
                  placeholder="Executive review comments..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
            );
          })}
        </div>
      )}

      {/* Tab: Correction Audit Log */}
      {activeTab === 'history' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          {project.correctionLogs.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No manual metadata edits recorded yet. Edits appear here to maintain full lineage
              between original data, AI metadata, and verified corrections.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {project.correctionLogs.map((entry) => (
                <div key={entry.id} className="p-4 flex items-start gap-3 text-xs">
                  <History className="w-4 h-4 text-indigo-600 dark:text-indigo-400 mt-0.5 shrink-0" />
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {entry.targetLabel}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600 dark:text-slate-400">
                        {entry.field} ({entry.source === 'gemini-instruction' ? 'Teach Gemini' : 'Manual Edit'})
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-400">
                        {new Date(entry.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <div className="text-slate-700 dark:text-slate-300">
                      Updated to: <span className="font-medium">&ldquo;{entry.newValue}&rdquo;</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
