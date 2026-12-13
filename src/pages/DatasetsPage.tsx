import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Upload, Trash2, RefreshCw, Table2, KeyRound, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import type { DatasetMeta, ProjectState } from '../types/analytics';
import { api, formatBytes } from '../services/api';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';

interface DatasetsPageProps {
  project: ProjectState;
  onUploadFiles: (files: File[], replaceDatasetId?: string) => Promise<void>;
  onDeleteDataset: (datasetId: string) => Promise<void>;
  onDeleteSampleDatasets: () => Promise<void>;
  onReloadSample: () => Promise<void>;
}

const ACCEPTED_TYPES = '.csv,.tsv,.json,.ndjson,.jsonl,.xml,.xlsx,.xls,.parquet';

export function DatasetsPage({
  project,
  onUploadFiles,
  onDeleteDataset,
  onDeleteSampleDatasets,
  onReloadSample,
}: DatasetsPageProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>(project.datasets[0]?.id ?? '');
  const [activeTab, setActiveTab] = useState<'preview' | 'schema'>('preview');
  const [deleteTarget, setDeleteTarget] = useState<DatasetMeta | null>(null);
  const [confirmDeleteSampleOpen, setConfirmDeleteSampleOpen] = useState(false);
  const [deletingSample, setDeletingSample] = useState(false);
  const [reloadingSample, setReloadingSample] = useState(false);

  const sampleDatasetsCount = project.datasets.filter((d) => d.isDemo).length;

  // Server-backed paginated preview state (prevents loading large datasets into browser memory)
  const [pageRows, setPageRows] = useState<Record<string, unknown>[]>([]);
  const [pageOffset, setPageOffset] = useState(0);
  const [totalRows, setTotalRows] = useState(0);
  const [loadingRows, setLoadingRows] = useState(false);
  const pageSize = 25;

  const selectedDataset =
    project.datasets.find((d) => d.id === selectedDatasetId) ?? project.datasets[0] ?? null;

  useEffect(() => {
    if (!selectedDataset) {
      setPageRows([]);
      setTotalRows(0);
      return;
    }
    if (selectedDataset.id !== selectedDatasetId) {
      setSelectedDatasetId(selectedDataset.id);
    }
    let cancelled = false;
    setLoadingRows(true);
    api
      .getDatasetRows(project.id, selectedDataset.id, pageOffset, pageSize)
      .then((res) => {
        if (!cancelled) {
          setPageRows(res.rows);
          setTotalRows(res.totalRows);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPageRows(selectedDataset.previewRows);
          setTotalRows(selectedDataset.rowCount);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRows(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, selectedDataset?.id, pageOffset]);

  const handleFilesSelected = async (fileList: FileList | null, replaceId?: string) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setUploading(true);
    setUploadProgressText(
      `Parsing, profiling, and indexing ${files.length} file${files.length > 1 ? 's' : ''} (${files
        .map((f) => f.name)
        .join(', ')})...`
    );
    try {
      await onUploadFiles(files, replaceId);
      setPageOffset(0);
    } finally {
      setUploading(false);
      setUploadProgressText('');
      setReplaceTargetId(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      if (replaceInputRef.current) replaceInputRef.current.value = '';
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    handleFilesSelected(e.dataTransfer.files);
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          My Datasets
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Upload multiple CSV, Parquet, JSON, XML, or Excel files. Data is parsed and indexed on the
          backend analytical engine so large tables stay responsive.
        </p>
      </div>

      {/* Multi-file Drag & Drop Upload Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border-2 border-dashed p-8 text-center transition-colors ${
          dragging
            ? 'border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/20'
            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_TYPES}
          aria-label="Upload dataset files"
          onChange={(e) => handleFilesSelected(e.target.files)}
          className="sr-only"
          id="dataset-file-input"
        />
        <input
          ref={replaceInputRef}
          type="file"
          accept={ACCEPTED_TYPES}
          aria-label="Replace dataset file"
          onChange={(e) => handleFilesSelected(e.target.files, replaceTargetId ?? undefined)}
          className="sr-only"
        />

        <div className="mx-auto w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
          <Upload className="w-5 h-5" />
        </div>

        <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
          Drop data files here or browse your computer
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Supported formats: CSV, Parquet, JSON, XML, XLSX, XLS · Up to 10 files simultaneously · 25 MB max per file
        </p>

        <div className="mt-4 flex items-center justify-center gap-3">
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-sm font-medium transition-colors disabled:opacity-50"
          >
            {uploading ? 'Processing files...' : 'Select Files to Upload'}
          </button>
        </div>

        {uploading && (
          <div className="mt-4 max-w-lg mx-auto">
            <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div className="h-full w-2/3 bg-indigo-600 dark:bg-indigo-400 animate-pulse rounded-full" />
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">{uploadProgressText}</p>
          </div>
        )}
      </div>

      {/* Dataset Inventory List */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Session Datasets ({project.datasets.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Kept in memory for this session only · Click a row to inspect schema and records
            </p>
          </div>

          {sampleDatasetsCount > 0 && (
            <button
              type="button"
              disabled={deletingSample}
              onClick={() => setConfirmDeleteSampleOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>
                {deletingSample
                  ? 'Deleting Sample Data...'
                  : `Delete Sample Data (${sampleDatasetsCount})`}
              </span>
            </button>
          )}
        </div>

        {project.datasets.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No datasets in this session workspace yet. Upload one or more files above.
            </p>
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{reloadingSample ? 'Loading Sample Data...' : 'Load Sample Data'}</span>
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {project.datasets.map((ds) => {
              const isSelected = selectedDataset?.id === ds.id;
              return (
                <div
                  key={ds.id}
                  className={`px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 transition-colors ${
                    isSelected
                      ? 'bg-indigo-50/50 dark:bg-indigo-500/10'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDatasetId(ds.id);
                      setPageOffset(0);
                    }}
                    className="flex-1 min-w-[220px] text-left focus:outline-none"
                  >
                    <div className="flex items-center gap-2">
                      <Table2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                        {ds.name}
                      </span>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        ({ds.tableName})
                      </span>
                      {ds.isDemo && (
                        <span className="text-xs text-amber-700 dark:text-amber-400 font-medium">
                          · Sample
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {ds.originalFileName} · {ds.format.toUpperCase()} · {formatBytes(ds.sizeBytes)} ·{' '}
                      {ds.rowCount.toLocaleString()} rows · {ds.columnCount} columns · Quality{' '}
                      {ds.qualityScore}/100 · {ds.status}
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setReplaceTargetId(ds.id);
                        replaceInputRef.current?.click();
                      }}
                      aria-label={`Replace dataset ${ds.tableName}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(ds)}
                      aria-label={`Remove dataset ${ds.tableName}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Selected Dataset Inspector */}
      {selectedDataset && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Inspecting <span className="font-mono">{selectedDataset.tableName}</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {selectedDataset.userDescription ||
                  selectedDataset.aiDescription ||
                  'Profiled table schema and paginated record preview.'}
              </p>
            </div>

            <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setActiveTab('preview')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  activeTab === 'preview'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Data Preview
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('schema')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  activeTab === 'schema'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Column Schema ({selectedDataset.columns.length})
              </button>
            </div>
          </div>

          {activeTab === 'preview' ? (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400">
                      {selectedDataset.columns.map((col) => (
                        <th key={col.name} className="py-2.5 px-4 font-mono font-medium whitespace-nowrap">
                          {col.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {loadingRows ? (
                      <tr>
                        <td
                          colSpan={selectedDataset.columns.length}
                          className="py-8 text-center text-slate-500"
                        >
                          Loading records...
                        </td>
                      </tr>
                    ) : (
                      pageRows.map((row, rIdx) => (
                        <tr key={rIdx} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                          {selectedDataset.columns.map((col) => {
                            const val = row[col.name];
                            const isNull = val === null || val === undefined || val === '';
                            return (
                              <td
                                key={col.name}
                                className={`py-2 px-4 font-mono whitespace-nowrap max-w-[260px] truncate tabular-nums ${
                                  isNull
                                    ? 'text-slate-400 dark:text-slate-600 italic'
                                    : 'text-slate-800 dark:text-slate-200'
                                }`}
                              >
                                {isNull ? 'null' : String(val)}
                              </td>
                            );
                          })}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                <span className="tabular-nums">
                  Showing {totalRows === 0 ? 0 : pageOffset + 1}–{Math.min(pageOffset + pageSize, totalRows)} of{' '}
                  {totalRows.toLocaleString()} rows
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pageOffset === 0}
                    onClick={() => setPageOffset((o) => Math.max(0, o - pageSize))}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={pageOffset + pageSize >= totalRows}
                    onClick={() => setPageOffset((o) => o + pageSize)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-5 font-medium">Column</th>
                    <th className="py-2.5 px-4 font-medium">Type</th>
                    <th className="py-2.5 px-4 font-medium text-right">Unique</th>
                    <th className="py-2.5 px-4 font-medium text-right">Missing</th>
                    <th className="py-2.5 px-4 font-medium">Range / Samples</th>
                    <th className="py-2.5 px-5 font-medium">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {selectedDataset.columns.map((col) => {
                    const effType = col.userCorrectedType ?? col.aiInferredType ?? col.originalType;
                    return (
                      <tr key={col.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                        <td className="py-3 px-5 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            {col.name}
                            {col.isPrimaryKeyCandidate && (
                              <span title="Primary key candidate" className="text-indigo-600 dark:text-indigo-400">
                                <KeyRound className="w-3 h-3" />
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">
                          {effType}
                          {col.userCorrectedType ? ' (verified)' : ''}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {col.uniqueCount.toLocaleString()}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {col.missingCount} ({col.missingPct}%)
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-500 dark:text-slate-400 max-w-[220px] truncate">
                          {col.min !== undefined && col.max !== undefined
                            ? `${col.min} .. ${col.max}`
                            : col.sampleValues.slice(0, 3).join(', ')}
                        </td>
                        <td className="py-3 px-5 text-slate-600 dark:text-slate-400 max-w-md">
                          {col.userDescription || col.aiDescription || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Remove "${deleteTarget?.name}"?`}
        description="This removes the dataset and any linked relationships from this session workspace. Your original local file is untouched."
        confirmLabel="Remove Dataset"
        destructive
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget) {
            const id = deleteTarget.id;
            setDeleteTarget(null);
            await onDeleteDataset(id);
          }
        }}
      />

      <ConfirmDialog
        open={confirmDeleteSampleOpen}
        title={`Delete all ${sampleDatasetsCount} sample datasets at once?`}
        description="Removes all preloaded sample datasets, sample relationships, and sample queries from this workspace. Any files you uploaded yourself remain intact."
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
