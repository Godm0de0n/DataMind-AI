import { useState } from 'react';
import {
  Check,
  X,
  ShieldCheck,
  Plus,
  RefreshCw,
  Pencil,
  Trash2,
  ArrowRight,
  Network,
} from 'lucide-react';
import type {
  NavigationView,
  ProjectState,
  Relationship,
  RelationshipCardinality,
  RelationshipStatus,
} from '../types/analytics';
import { api } from '../services/api';

interface RelationshipsPageProps {
  project: ProjectState;
  onRelationshipsUpdated: (rels: Relationship[]) => void;
  onNavigate: (view: NavigationView) => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}

export function RelationshipsPage({
  project,
  onRelationshipsUpdated,
  onNavigate,
  onToast,
}: RelationshipsPageProps) {
  const [filter, setFilter] = useState<'all' | RelationshipStatus>('all');
  const [discovering, setDiscovering] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [editingRel, setEditingRel] = useState<Relationship | null>(null);
  const [editCardinality, setEditCardinality] = useState<RelationshipCardinality>('many-to-one');
  const [editExplanation, setEditExplanation] = useState('');

  // Manual creation form state
  const [srcDsId, setSrcDsId] = useState(project.datasets[0]?.id ?? '');
  const [srcCol, setSrcCol] = useState(project.datasets[0]?.columns[0]?.name ?? '');
  const [tgtDsId, setTgtDsId] = useState(project.datasets[1]?.id ?? project.datasets[0]?.id ?? '');
  const [tgtCol, setTgtCol] = useState(
    project.datasets[1]?.columns[0]?.name ?? project.datasets[0]?.columns[0]?.name ?? ''
  );
  const [manualCard, setManualCard] = useState<RelationshipCardinality>('many-to-one');
  const [manualNote, setManualNote] = useState('');

  const filtered = project.relationships.filter((r) => (filter === 'all' ? true : r.status === filter));

  const srcDataset = project.datasets.find((d) => d.id === srcDsId);
  const tgtDataset = project.datasets.find((d) => d.id === tgtDsId);

  const handleDiscover = async (useGemini: boolean) => {
    setDiscovering(true);
    try {
      const res = await api.discoverRelationships(project.id, useGemini);
      onRelationshipsUpdated(res.relationships);
      onToast(
        'success',
        useGemini ? 'AI relationship discovery complete' : 'Statistical profiling complete',
        `Evaluated ${res.relationships.length} candidate links using actual value overlap.`
      );
    } catch (err) {
      onToast(
        'error',
        'Discovery error',
        err instanceof Error ? err.message : 'Unable to discover relationships.'
      );
    } finally {
      setDiscovering(false);
    }
  };

  const handleStatusChange = async (rel: Relationship, status: RelationshipStatus) => {
    try {
      const res = await api.updateRelationship(project.id, rel.id, { status });
      onRelationshipsUpdated(res.relationships);
      onToast('success', `Relationship marked as ${status}`);
    } catch (err) {
      onToast('error', 'Update failed', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRel) return;
    try {
      const res = await api.updateRelationship(project.id, editingRel.id, {
        cardinality: editCardinality,
        userExplanation: editExplanation,
      });
      onRelationshipsUpdated(res.relationships);
      setEditingRel(null);
      onToast('success', 'Relationship updated');
    } catch (err) {
      onToast('error', 'Update failed', err instanceof Error ? err.message : undefined);
    }
  };

  const handleCreateManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!srcDsId || !srcCol || !tgtDsId || !tgtCol) return;
    try {
      const res = await api.createRelationship(project.id, {
        sourceDatasetId: srcDsId,
        sourceColumn: srcCol,
        targetDatasetId: tgtDsId,
        targetColumn: tgtCol,
        cardinality: manualCard,
        userExplanation: manualNote,
      });
      onRelationshipsUpdated(res.relationships);
      setManualOpen(false);
      setManualNote('');
      onToast('success', 'Manual relationship verified and added to map');
    } catch (err) {
      onToast('error', 'Could not create relationship', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDelete = async (relId: string) => {
    try {
      const res = await api.deleteRelationship(project.id, relId);
      onRelationshipsUpdated(res.relationships);
      onToast('info', 'Relationship deleted');
    } catch (err) {
      onToast('error', 'Delete failed', err instanceof Error ? err.message : undefined);
    }
  };

  const counts = {
    all: project.relationships.length,
    suggested: project.relationships.filter((r) => r.status === 'suggested').length,
    accepted: project.relationships.filter((r) => r.status === 'accepted').length,
    verified: project.relationships.filter((r) => r.status === 'verified').length,
    rejected: project.relationships.filter((r) => r.status === 'rejected').length,
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Suggested Relationships
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Automatically discovered by combining key uniqueness, column naming, actual value
            overlap, and Gemini semantic reasoning.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={discovering || project.datasets.length < 2}
            onClick={() => handleDiscover(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${discovering ? 'animate-spin' : ''}`} />
            <span>{discovering ? 'Analyzing...' : 'Run AI Discovery'}</span>
          </button>

          <button
            type="button"
            disabled={project.datasets.length < 2}
            onClick={() => setManualOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-xs font-medium disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Relationship</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('erd')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-indigo-700 dark:text-indigo-400 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <Network className="w-3.5 h-3.5" />
            <span>Open ER Map</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80">
        {(['all', 'suggested', 'accepted', 'verified', 'rejected'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
              filter === tab
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {tab} ({counts[tab]})
          </button>
        ))}
      </div>

      {/* Relationships List */}
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          {project.datasets.length < 2
            ? 'Upload at least two datasets to discover cross-table relationships.'
            : 'No relationships match this filter.'}
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((rel) => {
            const statusText =
              rel.status === 'verified'
                ? 'User Verified'
                : rel.status === 'accepted'
                ? 'Accepted'
                : rel.status === 'rejected'
                ? 'Rejected'
                : 'AI Suggested';
            const statusColor =
              rel.status === 'verified'
                ? 'text-emerald-700 dark:text-emerald-400'
                : rel.status === 'accepted'
                ? 'text-indigo-700 dark:text-indigo-400'
                : rel.status === 'rejected'
                ? 'text-red-600 dark:text-red-400'
                : 'text-amber-700 dark:text-amber-400';

            return (
              <article
                key={rel.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    {/* Table -> Table header */}
                    <div className="flex flex-wrap items-center gap-2 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <span>
                        {rel.sourceTable}.{rel.sourceColumn}
                      </span>
                      <ArrowRight className="w-4 h-4 text-slate-400" />
                      <span>
                        {rel.targetTable}.{rel.targetColumn}
                      </span>
                    </div>

                    {/* Unboxed clean metadata line */}
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className={`font-semibold ${statusColor}`}>{statusText}</span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize">{rel.cardinality}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Confidence {rel.confidence}%
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Origin:{' '}
                        {rel.origin === 'manual'
                          ? 'Manual'
                          : rel.origin === 'ai-assisted'
                          ? 'Statistical + Gemini'
                          : 'Statistical Profiling'}
                      </span>
                    </div>
                  </div>

                  {/* Action Controls */}
                  <div className="flex flex-wrap items-center gap-2">
                    {rel.status !== 'accepted' && rel.status !== 'verified' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(rel, 'accepted')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-indigo-700 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/30"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Accept
                      </button>
                    )}

                    {rel.status !== 'verified' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(rel, 'verified')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Verify
                      </button>
                    )}

                    {rel.status !== 'rejected' && (
                      <button
                        type="button"
                        onClick={() => handleStatusChange(rel, 'rejected')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 dark:hover:text-red-400"
                      >
                        <X className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setEditingRel(rel);
                        setEditCardinality(rel.cardinality);
                        setEditExplanation(rel.userExplanation ?? rel.aiExplanation);
                      }}
                      aria-label={`Edit relationship ${rel.sourceTable}.${rel.sourceColumn}`}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDelete(rel.id)}
                      aria-label={`Delete relationship ${rel.sourceTable}.${rel.sourceColumn}`}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 dark:hover:text-red-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Explanation */}
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {rel.userExplanation || rel.aiExplanation}
                </p>

                {/* Supporting Statistical Evidence */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Actual Value Overlap</div>
                    <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {rel.evidence.overlapPct}% ({rel.evidence.matchingValuesCount} keys)
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Distinct Keys</div>
                    <div className="mt-0.5 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {rel.evidence.sourceDistinctCount} → {rel.evidence.targetDistinctCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Name & Type Signal</div>
                    <div className="mt-0.5 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {rel.evidence.nameSimilarity}% match · {rel.evidence.typeMatch ? 'Types compatible' : 'Cast needed'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 dark:text-slate-400">Sample Matching Values</div>
                    <div className="mt-0.5 font-mono text-slate-700 dark:text-slate-300 truncate">
                      {rel.evidence.sampleMatches.length > 0
                        ? rel.evidence.sampleMatches.join(', ')
                        : 'None'}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Manual Relationship Modal */}
      {manualOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="manual-rel-title"
        >
          <form
            onSubmit={handleCreateManual}
            className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4"
          >
            <h2 id="manual-rel-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Create Manual Relationship
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Source Dataset
                </label>
                <select
                  value={srcDsId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSrcDsId(id);
                    const ds = project.datasets.find((d) => d.id === id);
                    setSrcCol(ds?.columns[0]?.name ?? '');
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {project.datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.tableName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Source Column
                </label>
                <select
                  value={srcCol}
                  onChange={(e) => setSrcCol(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                >
                  {(srcDataset?.columns ?? []).map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Dataset
                </label>
                <select
                  value={tgtDsId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setTgtDsId(id);
                    const ds = project.datasets.find((d) => d.id === id);
                    setTgtCol(ds?.columns[0]?.name ?? '');
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {project.datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.tableName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Target Column
                </label>
                <select
                  value={tgtCol}
                  onChange={(e) => setTgtCol(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                >
                  {(tgtDataset?.columns ?? []).map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Cardinality
              </label>
              <select
                value={manualCard}
                onChange={(e) => setManualCard(e.target.value as RelationshipCardinality)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="many-to-one">Many-to-One (N:1)</option>
                <option value="one-to-many">One-to-Many (1:N)</option>
                <option value="one-to-one">One-to-One (1:1)</option>
                <option value="many-to-many">Many-to-Many (N:M)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Description
              </label>
              <textarea
                rows={2}
                value={manualNote}
                onChange={(e) => setManualNote(e.target.value)}
                placeholder="Explain how these two tables join..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                Add & Verify
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Relationship Modal */}
      {editingRel && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-rel-title"
        >
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4"
          >
            <h2 id="edit-rel-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Edit Relationship
            </h2>
            <p className="text-xs font-mono text-slate-500">
              {editingRel.sourceTable}.{editingRel.sourceColumn} → {editingRel.targetTable}.
              {editingRel.targetColumn}
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Cardinality
              </label>
              <select
                value={editCardinality}
                onChange={(e) => setEditCardinality(e.target.value as RelationshipCardinality)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="many-to-one">Many-to-One (N:1)</option>
                <option value="one-to-many">One-to-Many (1:N)</option>
                <option value="one-to-one">One-to-One (1:1)</option>
                <option value="many-to-many">Many-to-Many (N:M)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Verified Description
              </label>
              <textarea
                rows={3}
                value={editExplanation}
                onChange={(e) => setEditExplanation(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingRel(null)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
