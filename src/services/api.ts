import type {
  ChatMessage,
  DashboardChartSpec,
  DataQualityIssue,
  InferredColumnType,
  InsightItem,
  ProjectState,
  ProjectSummary,
  Relationship,
  RelationshipCardinality,
  RelationshipStatus,
  SavedQuery,
  SqlExecutionResult,
} from '../types/analytics';

let activeSessionId: string | null = null;
let teardownRegistered = false;

function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sess-${crypto.randomUUID()}`;
  }
  return `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function registerSessionTeardown(): void {
  if (teardownRegistered || typeof window === 'undefined') return;
  teardownRegistered = true;

  // Ensure no legacy sessionStorage key lingers across reloads
  try {
    window.sessionStorage.removeItem('datamind-session-id');
  } catch {
    // Ignore storage error
  }

  const tearDown = () => {
    if (!activeSessionId) return;
    const idToClear = activeSessionId;
    const url = `/api/session/clear?sessionId=${encodeURIComponent(idToClear)}`;
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const payload = new Blob([JSON.stringify({ sessionId: idToClear })], {
        type: 'application/json',
      });
      navigator.sendBeacon(url, payload);
    } else {
      void fetch(url, { method: 'POST', keepalive: true });
    }
  };

  window.addEventListener('pagehide', tearDown);
}

export function getSessionId(): string {
  registerSessionTeardown();
  if (!activeSessionId) {
    activeSessionId = generateSessionId();
  }
  return activeSessionId;
}

export function rotateSessionId(): string {
  registerSessionTeardown();
  activeSessionId = generateSessionId();
  return activeSessionId;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (!headers.has('X-Session-Id')) {
    headers.set('X-Session-Id', getSessionId());
  }
  const res = await fetch(url, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getHealth: () =>
    requestJson<{
      status: string;
      engine: string;
      dialect: string;
      geminiConfigured: boolean;
      sessionOnly?: boolean;
    }>('/api/health'),

  clearSession: async () => {
    const currentId = getSessionId();
    const res = await requestJson<{ cleared: boolean }>('/api/session', {
      method: 'DELETE',
      headers: { 'X-Session-Id': currentId },
    });
    rotateSessionId();
    return res;
  },

  listProjects: () => requestJson<{ projects: ProjectSummary[] }>('/api/projects'),

  createProject: (name: string, description: string) =>
    requestJson<{ project: ProjectState }>('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description }),
    }),

  deleteProject: (projectId: string) =>
    requestJson<{ deleted: boolean; projects: ProjectSummary[] }>(
      `/api/projects/${encodeURIComponent(projectId)}`,
      { method: 'DELETE' }
    ),

  getProject: (projectId: string) =>
    requestJson<{
      project: ProjectState;
      charts: DashboardChartSpec[];
      qualityIssues: DataQualityIssue[];
    }>(`/api/projects/${encodeURIComponent(projectId)}`),

  resetDemo: () =>
    requestJson<{
      project: ProjectState;
      charts: DashboardChartSpec[];
      qualityIssues: DataQualityIssue[];
    }>('/api/projects/demo/reset', { method: 'POST' }),

  uploadFiles: async (projectId: string, files: File[], replaceDatasetId?: string) => {
    const form = new FormData();
    for (const file of files) {
      form.append('files', file);
    }
    if (replaceDatasetId) {
      form.append('replaceDatasetId', replaceDatasetId);
    }
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/upload`, {
      method: 'POST',
      headers: { 'X-Session-Id': getSessionId() },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { error?: string }).error || 'Upload failed.');
    }
    return data as {
      warnings: string[];
      project: ProjectState;
      charts: DashboardChartSpec[];
      qualityIssues: DataQualityIssue[];
    };
  },

  deleteSampleDatasets: (projectId: string) =>
    requestJson<{
      removedCount: number;
      project: ProjectState;
      charts: DashboardChartSpec[];
      qualityIssues: DataQualityIssue[];
    }>(`/api/projects/${encodeURIComponent(projectId)}/datasets/sample`, {
      method: 'DELETE',
    }),

  deleteDataset: (projectId: string, datasetId: string) =>
    requestJson<{
      project: ProjectState;
      charts: DashboardChartSpec[];
      qualityIssues: DataQualityIssue[];
    }>(`/api/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(datasetId)}`, {
      method: 'DELETE',
    }),

  getDatasetRows: (projectId: string, datasetId: string, offset = 0, limit = 50) =>
    requestJson<{
      columns: string[];
      rows: Record<string, unknown>[];
      totalRows: number;
      offset: number;
      limit: number;
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/datasets/${encodeURIComponent(
        datasetId
      )}/rows?offset=${offset}&limit=${limit}`
    ),

  executeSql: (projectId: string, sql: string) =>
    requestJson<{ result: SqlExecutionResult }>(
      `/api/projects/${encodeURIComponent(projectId)}/sql/execute`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql }),
      }
    ),

  generateSql: (projectId: string, prompt: string) =>
    requestJson<{
      generated: {
        canAnswer: boolean;
        cannotAnswerReason?: string;
        sql: string;
        explanation: string;
        datasetsUsed: string[];
        columnsUsed: string[];
      };
      dialect: string;
    }>(`/api/projects/${encodeURIComponent(projectId)}/sql/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt }),
    }),

  explainSql: (projectId: string, sql: string) =>
    requestJson<{
      explanation: { summary: string; steps: string[]; performanceNotes: string };
    }>(`/api/projects/${encodeURIComponent(projectId)}/sql/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql }),
    }),

  fixSql: (projectId: string, sql: string, errorMessage: string) =>
    requestJson<{
      fix: { diagnosis: string; correctedSql: string; changesMade: string };
    }>(`/api/projects/${encodeURIComponent(projectId)}/sql/fix`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, errorMessage }),
    }),

  saveQuery: (
    projectId: string,
    payload: { name: string; description?: string; sql: string; lastRunMs?: number }
  ) =>
    requestJson<{ savedQuery: SavedQuery; savedQueries: SavedQuery[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/saved-queries`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  deleteSavedQuery: (projectId: string, queryId: string) =>
    requestJson<{ savedQueries: SavedQuery[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/saved-queries/${encodeURIComponent(queryId)}`,
      { method: 'DELETE' }
    ),

  askDataChat: (projectId: string, question: string) =>
    requestJson<{ userMessage: ChatMessage; assistantMessage: ChatMessage }>(
      `/api/projects/${encodeURIComponent(projectId)}/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      }
    ),

  clearChat: (projectId: string) =>
    requestJson<{ ok: boolean }>(`/api/projects/${encodeURIComponent(projectId)}/chat`, {
      method: 'DELETE',
    }),

  discoverRelationships: (projectId: string, useGemini = true) =>
    requestJson<{ relationships: Relationship[]; aiEnhanced: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/relationships/discover`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ useGemini }),
      }
    ),

  updateRelationship: (
    projectId: string,
    relId: string,
    patch: {
      status?: RelationshipStatus;
      cardinality?: RelationshipCardinality;
      userExplanation?: string;
      notes?: string;
    }
  ) =>
    requestJson<{ relationship: Relationship; relationships: Relationship[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/relationships/${encodeURIComponent(relId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }
    ),

  createRelationship: (
    projectId: string,
    payload: {
      sourceDatasetId: string;
      sourceColumn: string;
      targetDatasetId: string;
      targetColumn: string;
      cardinality: RelationshipCardinality;
      userExplanation?: string;
    }
  ) =>
    requestJson<{ relationship: Relationship; relationships: Relationship[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/relationships`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),

  deleteRelationship: (projectId: string, relId: string) =>
    requestJson<{ relationships: Relationship[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/relationships/${encodeURIComponent(relId)}`,
      { method: 'DELETE' }
    ),

  saveErdPositions: (projectId: string, positions: Record<string, { x: number; y: number }>) =>
    requestJson<{ erdPositions: Record<string, { x: number; y: number }> }>(
      `/api/projects/${encodeURIComponent(projectId)}/erd/positions`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ positions }),
      }
    ),

  generateInsights: (projectId: string) =>
    requestJson<{ insights: InsightItem[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/insights/generate`,
      { method: 'POST' }
    ),

  updateInsight: (
    projectId: string,
    insightId: string,
    patch: { userEditedSummary?: string; notes?: string }
  ) =>
    requestJson<{ insight: InsightItem; insights: InsightItem[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/insights/${encodeURIComponent(insightId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }
    ),

  getQualityRecommendations: (projectId: string) =>
    requestJson<{
      recommendations: {
        executiveSummary: string;
        prioritizedActions: {
          title: string;
          tableName: string;
          impact: 'high' | 'medium' | 'low';
          action: string;
          sqlPreview: string;
        }[];
      };
    }>(`/api/projects/${encodeURIComponent(projectId)}/quality/recommendations`, {
      method: 'POST',
    }),

  updateDatasetMetadata: (
    projectId: string,
    datasetId: string,
    patch: { userDescription?: string; notes?: string }
  ) =>
    requestJson<{ project: ProjectState }>(
      `/api/projects/${encodeURIComponent(projectId)}/metadata/dataset/${encodeURIComponent(
        datasetId
      )}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }
    ),

  updateColumnMetadata: (
    projectId: string,
    datasetId: string,
    columnName: string,
    patch: {
      userDescription?: string;
      userCorrectedType?: InferredColumnType;
      dataDictionaryTerm?: string;
      notes?: string;
    }
  ) =>
    requestJson<{ project: ProjectState }>(
      `/api/projects/${encodeURIComponent(projectId)}/metadata/dataset/${encodeURIComponent(
        datasetId
      )}/column/${encodeURIComponent(columnName)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }
    ),

  teachGeminiCorrection: (projectId: string, instruction: string) =>
    requestJson<{ summary: string; appliedCount: number; project: ProjectState }>(
      `/api/projects/${encodeURIComponent(projectId)}/metadata/teach`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instruction }),
      }
    ),
};

export function downloadCsvFile(
  fileName: string,
  columns: string[],
  rows: Record<string, unknown>[]
): void {
  const escapeCell = (val: unknown) => {
    const str = val === null || val === undefined ? '' : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [
    columns.map(escapeCell).join(','),
    ...rows.map((row) => columns.map((col) => escapeCell(row[col])).join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, fileName.endsWith('.csv') ? fileName : `${fileName}.csv`);
}

export function downloadJsonFile(fileName: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8;' });
  triggerBlobDownload(blob, fileName.endsWith('.json') ? fileName : `${fileName}.json`);
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
