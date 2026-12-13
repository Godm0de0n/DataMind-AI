import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  MarkerType,
  useNodesState,
  useEdgesState,
  type Node,
  type Edge,
  type NodeProps,
} from '@xyflow/react';
import { toPng, toSvg } from 'html-to-image';
import { jsPDF } from 'jspdf';
import {
  KeyRound,
  Link2,
  LayoutGrid,
  Download,
  X,
  Trash2,
  ShieldCheck,
  Plus,
} from 'lucide-react';
import type { DatasetMeta, ProjectState, Relationship, RelationshipCardinality } from '../types/analytics';
import { api } from '../services/api';

interface TableNodeData extends Record<string, unknown> {
  dataset: DatasetMeta;
  fkColumns: Set<string>;
  highlighted: boolean;
  dimmed: boolean;
}

function ErdTableNode({ data }: NodeProps<Node<TableNodeData>>) {
  const { dataset, fkColumns, highlighted, dimmed } = data;
  return (
    <div
      className={`w-[252px] rounded-xl border bg-white dark:bg-slate-900 shadow-sm transition-opacity ${
        highlighted
          ? 'border-indigo-500 ring-2 ring-indigo-500/25'
          : 'border-slate-200 dark:border-slate-700'
      } ${dimmed ? 'opacity-40' : 'opacity-100'}`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2.5 !h-2.5 !bg-indigo-500 !border-2 !border-white dark:!border-slate-900"
      />
      <Handle
        type="source"
        position={Position.Right}
        className="!w-2.5 !h-2.5 !bg-indigo-500 !border-2 !border-white dark:!border-slate-900"
      />

      {/* Table Header */}
      <div className="px-3.5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 rounded-t-xl flex items-center justify-between gap-2">
        <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
          {dataset.tableName}
        </span>
        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
          {dataset.rowCount.toLocaleString()} rows
        </span>
      </div>

      {/* Column Rows */}
      <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-60 overflow-y-auto">
        {dataset.columns.map((col) => {
          const effType = col.userCorrectedType ?? col.aiInferredType ?? col.originalType;
          const isFk = fkColumns.has(col.name) || col.isForeignKeyCandidate;
          return (
            <div
              key={col.name}
              className="px-3.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                {col.isPrimaryKeyCandidate ? (
                  <KeyRound className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                ) : isFk ? (
                  <Link2 className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0" />
                ) : (
                  <span className="w-3 shrink-0" />
                )}
                <span className="font-mono text-slate-800 dark:text-slate-200 truncate">
                  {col.name}
                </span>
              </div>
              <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500 shrink-0">
                {effType}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const nodeTypes = { erdTable: ErdTableNode };

function cardinalityLabel(c: RelationshipCardinality): string {
  switch (c) {
    case 'one-to-one':
      return '1 : 1';
    case 'one-to-many':
      return '1 : N';
    case 'many-to-one':
      return 'N : 1';
    case 'many-to-many':
      return 'N : M';
  }
}

interface RelationshipMapPageProps {
  project: ProjectState;
  darkMode: boolean;
  onRelationshipsUpdated: (rels: Relationship[]) => void;
  onPositionsSaved: (positions: Record<string, { x: number; y: number }>) => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}

export function RelationshipMapPage({
  project,
  darkMode,
  onRelationshipsUpdated,
  onPositionsSaved,
  onToast,
}: RelationshipMapPageProps) {
  const diagramRef = useRef<HTMLDivElement>(null);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [showSuggested, setShowSuggested] = useState(true);
  const [addModalOpen, setAddModalOpen] = useState(false);

  const [srcDsId, setSrcDsId] = useState(project.datasets[0]?.id ?? '');
  const [srcCol, setSrcCol] = useState(project.datasets[0]?.columns[0]?.name ?? '');
  const [tgtDsId, setTgtDsId] = useState(project.datasets[1]?.id ?? project.datasets[0]?.id ?? '');
  const [tgtCol, setTgtCol] = useState(project.datasets[1]?.columns[0]?.name ?? '');
  const [newCard, setNewCard] = useState<RelationshipCardinality>('many-to-one');

  const visibleRels = useMemo(
    () =>
      project.relationships.filter((r) =>
        r.status === 'rejected' ? false : showSuggested ? true : r.status !== 'suggested'
      ),
    [project.relationships, showSuggested]
  );

  // Connected tables set when a table node is selected
  const connectedTableIds = useMemo(() => {
    if (!selectedTableId) return null;
    const set = new Set<string>([selectedTableId]);
    for (const r of visibleRels) {
      if (r.sourceDatasetId === selectedTableId) set.add(r.targetDatasetId);
      if (r.targetDatasetId === selectedTableId) set.add(r.sourceDatasetId);
    }
    return set;
  }, [selectedTableId, visibleRels]);

  const buildNodes = useCallback(
    (positionsOverride?: Record<string, { x: number; y: number }>): Node<TableNodeData>[] => {
      const posMap = positionsOverride ?? project.erdPositions ?? {};
      return project.datasets.map((ds, idx) => {
        const fkCols = new Set<string>();
        for (const r of visibleRels) {
          if (r.sourceDatasetId === ds.id) fkCols.add(r.sourceColumn);
        }
        const savedPos = posMap[ds.tableName];
        const colIdx = idx % 3;
        const rowIdx = Math.floor(idx / 3);
        const position = savedPos ?? { x: 60 + colIdx * 340, y: 60 + rowIdx * 320 };

        return {
          id: ds.id,
          type: 'erdTable',
          position,
          data: {
            dataset: ds,
            fkColumns: fkCols,
            highlighted: selectedTableId === ds.id,
            dimmed: Boolean(connectedTableIds && !connectedTableIds.has(ds.id)),
          },
        };
      });
    },
    [project.datasets, project.erdPositions, visibleRels, selectedTableId, connectedTableIds]
  );

  const buildEdges = useCallback((): Edge[] => {
    return visibleRels.map((rel) => {
      const isVerified = rel.status === 'verified';
      const isSuggested = rel.status === 'suggested';
      const isConnectedToSelected =
        !selectedTableId ||
        rel.sourceDatasetId === selectedTableId ||
        rel.targetDatasetId === selectedTableId;
      const stroke = isVerified ? '#10B981' : isSuggested ? '#F59E0B' : '#4F46E5';

      const colLabel =
        rel.sourceColumn === rel.targetColumn
          ? rel.sourceColumn
          : `${rel.sourceColumn} → ${rel.targetColumn}`;

      return {
        id: rel.id,
        source: rel.sourceDatasetId,
        target: rel.targetDatasetId,
        type: 'smoothstep',
        zIndex: 10,
        animated: isSuggested,
        label: `${colLabel} (${cardinalityLabel(rel.cardinality)})`,
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 4,
        labelStyle: {
          fill: darkMode ? '#E2E8F0' : '#1E293B',
          fontSize: 11,
          fontFamily: 'JetBrains Mono, monospace',
          fontWeight: 500,
        },
        labelBgStyle: {
          fill: darkMode ? '#0F172A' : '#FFFFFF',
          fillOpacity: 0.96,
          stroke: darkMode ? '#334155' : '#E2E8F0',
          strokeWidth: 1,
        },
        style: {
          stroke,
          strokeWidth: selectedEdgeId === rel.id ? 3 : 2,
          strokeDasharray: isSuggested ? '5 4' : undefined,
          opacity: isConnectedToSelected ? 1 : 0.25,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: stroke,
        },
      };
    });
  }, [visibleRels, selectedTableId, selectedEdgeId, darkMode]);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<TableNodeData>>(buildNodes());
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(buildEdges());

  useEffect(() => {
    setNodes((prev) => {
      const prevPos = new Map(prev.map((n) => [n.id, n.position]));
      return buildNodes().map((n) => ({
        ...n,
        position: prevPos.get(n.id) ?? n.position,
      }));
    });
  }, [buildNodes, setNodes]);

  useEffect(() => {
    setEdges(buildEdges());
  }, [buildEdges, setEdges]);

  const handleAutoArrange = async () => {
    const arranged: Record<string, { x: number; y: number }> = {};
    const cols = Math.max(2, Math.ceil(Math.sqrt(project.datasets.length)));
    project.datasets.forEach((ds, idx) => {
      arranged[ds.tableName] = {
        x: 40 + (idx % cols) * 410,
        y: 40 + Math.floor(idx / cols) * 340,
      };
    });
    setNodes(buildNodes(arranged));
    onPositionsSaved(arranged);
    try {
      await api.saveErdPositions(project.id, arranged);
      onToast('info', 'Layout arranged automatically');
    } catch {
      // Non-fatal
    }
  };

  const handleNodeDragStop = async () => {
    const posMap: Record<string, { x: number; y: number }> = {};
    for (const n of nodes) {
      const ds = project.datasets.find((d) => d.id === n.id);
      if (ds) {
        posMap[ds.tableName] = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
      }
    }
    onPositionsSaved(posMap);
    try {
      await api.saveErdPositions(project.id, posMap);
    } catch {
      // Ignore transient save error
    }
  };

  const handleExport = async (format: 'png' | 'svg' | 'pdf') => {
    const el = diagramRef.current;
    if (!el) return;
    try {
      const bgColor = darkMode ? '#0B0F19' : '#F8FAFC';
      if (format === 'svg') {
        const dataUrl = await toSvg(el, { backgroundColor: bgColor });
        downloadDataUrl(dataUrl, `${project.name.toLowerCase().replace(/\s+/g, '_')}_erd.svg`);
      } else if (format === 'png') {
        const dataUrl = await toPng(el, { backgroundColor: bgColor, pixelRatio: 2 });
        downloadDataUrl(dataUrl, `${project.name.toLowerCase().replace(/\s+/g, '_')}_erd.png`);
      } else {
        const dataUrl = await toPng(el, { backgroundColor: bgColor, pixelRatio: 2 });
        const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
        const pageW = pdf.internal.pageSize.getWidth();
        const pageH = pdf.internal.pageSize.getHeight();
        pdf.addImage(dataUrl, 'PNG', 20, 20, pageW - 40, pageH - 40);
        pdf.save(`${project.name.toLowerCase().replace(/\s+/g, '_')}_erd.pdf`);
      }
      onToast('success', `Exported ER Diagram as ${format.toUpperCase()}`);
    } catch (err) {
      onToast('error', `Export ${format.toUpperCase()} failed`, err instanceof Error ? err.message : undefined);
    }
  };

  const selectedDataset = project.datasets.find((d) => d.id === selectedTableId) ?? null;
  const selectedRelationship = project.relationships.find((r) => r.id === selectedEdgeId) ?? null;

  const handleAddRelation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!srcDsId || !srcCol || !tgtDsId || !tgtCol) return;
    try {
      const res = await api.createRelationship(project.id, {
        sourceDatasetId: srcDsId,
        sourceColumn: srcCol,
        targetDatasetId: tgtDsId,
        targetColumn: tgtCol,
        cardinality: newCard,
      });
      onRelationshipsUpdated(res.relationships);
      setAddModalOpen(false);
      onToast('success', 'Relationship added to diagram');
    } catch (err) {
      onToast('error', 'Failed to add relationship', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Data Relationship Map
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Interactive Entity Relationship Diagram synced with accepted and verified relationships.
            Drag tables, click any table or line to inspect details.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSuggested((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
              showSuggested
                ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
            }`}
          >
            {showSuggested ? 'Showing Suggested Links' : 'Verified/Accepted Only'}
          </button>

          <button
            type="button"
            onClick={handleAutoArrange}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            Auto Arrange
          </button>

          <button
            type="button"
            disabled={project.datasets.length < 2}
            onClick={() => setAddModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            Link Tables
          </button>

          <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden">
            {(['png', 'svg', 'pdf'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => handleExport(fmt)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border-r last:border-r-0 border-slate-200 dark:border-slate-700 uppercase"
              >
                <Download className="w-3 h-3" />
                {fmt}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Legend line */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <KeyRound className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" /> Primary Key
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Link2 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" /> Foreign Key
        </span>
        <span>Solid Green: Verified · Solid Indigo: Accepted · Dashed Amber: AI Suggested</span>
      </div>

      {/* Diagram Canvas + Optional Right Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div
          ref={diagramRef}
          data-testid="erd-canvas"
          className={`${
            selectedDataset || selectedRelationship ? 'xl:col-span-8' : 'xl:col-span-12'
          } h-[600px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B0F19] overflow-hidden`}
        >
          {project.datasets.length === 0 ? (
            <div className="h-full flex items-center justify-center text-sm text-slate-500">
              Upload datasets to render the visual Entity Relationship Diagram.
            </div>
          ) : (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onNodeDragStop={handleNodeDragStop}
              onNodeClick={(_e, node) => {
                setSelectedTableId((prev) => (prev === node.id ? null : node.id));
                setSelectedEdgeId(null);
              }}
              onEdgeClick={(_e, edge) => {
                setSelectedEdgeId(edge.id);
                setSelectedTableId(null);
              }}
              onPaneClick={() => {
                setSelectedTableId(null);
                setSelectedEdgeId(null);
              }}
              fitView
              fitViewOptions={{ padding: 0.22 }}
            >
              <Background color={darkMode ? '#1E293B' : '#CBD5E1'} gap={20} size={1} />
              <Controls />
            </ReactFlow>
          )}
        </div>

        {/* Table or Relationship Details Inspector */}
        {(selectedDataset || selectedRelationship) && (
          <aside className="xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 h-[600px] overflow-y-auto">
            {selectedDataset && (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Table Schema</div>
                    <h2 className="font-mono text-base font-bold text-slate-900 dark:text-slate-100">
                      {selectedDataset.tableName}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedTableId(null)}
                    aria-label="Close table inspector"
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {selectedDataset.userDescription || selectedDataset.aiDescription || 'No description yet.'}
                </p>

                <div className="text-xs text-slate-500 tabular-nums">
                  {selectedDataset.rowCount.toLocaleString()} rows · {selectedDataset.columnCount} columns · Quality {selectedDataset.qualityScore}/100
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                  {selectedDataset.columns.map((col) => (
                    <div key={col.name} className="py-2.5 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {col.name}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {col.userCorrectedType ?? col.aiInferredType ?? col.originalType}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {col.userDescription || col.aiDescription || `${col.uniqueCount} unique · ${col.missingCount} null`}
                      </p>
                    </div>
                  ))}
                </div>
              </>
            )}

            {selectedRelationship && (
              <>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">Relationship Details</div>
                    <h2 className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                      {selectedRelationship.sourceTable}.{selectedRelationship.sourceColumn} →{' '}
                      {selectedRelationship.targetTable}.{selectedRelationship.targetColumn}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedEdgeId(null)}
                    aria-label="Close relationship inspector"
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
                  <div>
                    Status: <span className="font-semibold capitalize text-slate-900 dark:text-slate-100">{selectedRelationship.status}</span>
                  </div>
                  <div>
                    Cardinality: <span className="font-semibold capitalize">{selectedRelationship.cardinality}</span>
                  </div>
                  <div className="font-mono tabular-nums">
                    Confidence: {selectedRelationship.confidence}% · Overlap: {selectedRelationship.evidence.overlapPct}%
                  </div>
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {selectedRelationship.userExplanation || selectedRelationship.aiExplanation}
                </p>

                <div className="flex items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  {selectedRelationship.status !== 'verified' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await api.updateRelationship(project.id, selectedRelationship.id, {
                          status: 'verified',
                        });
                        onRelationshipsUpdated(res.relationships);
                        onToast('success', 'Relationship verified');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      Verify
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={async () => {
                      const res = await api.deleteRelationship(project.id, selectedRelationship.id);
                      onRelationshipsUpdated(res.relationships);
                      setSelectedEdgeId(null);
                      onToast('info', 'Relationship removed from diagram');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                </div>
              </>
            )}
          </aside>
        )}
      </div>

      {/* Quick Link Tables Modal */}
      {addModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="erd-add-link-title"
        >
          <form
            onSubmit={handleAddRelation}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4"
          >
            <h2 id="erd-add-link-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Link Tables on Relationship Map
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Source Table</label>
                <select
                  value={srcDsId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSrcDsId(id);
                    setSrcCol(project.datasets.find((d) => d.id === id)?.columns[0]?.name ?? '');
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs"
                >
                  {project.datasets.map((d) => (
                    <option key={d.id} value={d.id}>{d.tableName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Source Column</label>
                <select
                  value={srcCol}
                  onChange={(e) => setSrcCol(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-mono"
                >
                  {(project.datasets.find((d) => d.id === srcDsId)?.columns ?? []).map((c) => (
                    <option key={c.name} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Target Table</label>
                <select
                  value={tgtDsId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setTgtDsId(id);
                    setTgtCol(project.datasets.find((d) => d.id === id)?.columns[0]?.name ?? '');
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs"
                >
                  {project.datasets.map((d) => (
                    <option key={d.id} value={d.id}>{d.tableName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Target Column</label>
                <select
                  value={tgtCol}
                  onChange={(e) => setTgtCol(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-mono"
                >
                  {(project.datasets.find((d) => d.id === tgtDsId)?.columns ?? []).map((c) => (
                    <option key={c.name} value={c.name}>{c.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Cardinality</label>
              <select
                value={newCard}
                onChange={(e) => setNewCard(e.target.value as RelationshipCardinality)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs"
              >
                <option value="many-to-one">Many-to-One (N:1)</option>
                <option value="one-to-many">One-to-Many (1:N)</option>
                <option value="one-to-one">One-to-One (1:1)</option>
                <option value="many-to-many">Many-to-Many (N:M)</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white"
              >
                Add Link
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function downloadDataUrl(dataUrl: string, fileName: string) {
  const link = document.createElement('a');
  link.download = fileName;
  link.href = dataUrl;
  link.click();
}
