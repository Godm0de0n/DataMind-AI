import type {
  ChatMessage,
  DataQualityIssue,
  DatasetMeta,
  InsightItem,
  MetadataCorrectionLog,
  ProjectState,
  ProjectSummary,
  Relationship,
  SavedQuery,
} from '../../src/types/analytics.ts';
import { buildDemoSeedTables } from './demoData.ts';
import { profileDataset } from './profiler.ts';
import { discoverRelationships } from './relationshipDetector.ts';
import {
  generateAutoDashboardCharts,
  generateBaselineInsights,
  LocalAnalyticalEngine,
} from './queryEngine.ts';

const DEMO_PROJECT_ID = 'demo-retail-commerce';
const SAMPLE_QUERY_IDS = new Set(['sq-top-customers', 'sq-monthly-trend', 'sq-product-margin']);

/**
 * Strictly in-memory workspace store scoped to a single ephemeral browser session.
 * Never persists workspaces, datasets, or rows to disk.
 */
export class WorkspaceStore {
  readonly engine = new LocalAnalyticalEngine();
  private projects = new Map<string, ProjectState>();
  private datasetRows = new Map<string, Record<string, unknown>[]>();
  private qualityIssuesCache = new Map<string, DataQualityIssue[]>();
  private demoInitialized = false;

  private rowKey(projectId: string, datasetId: string): string {
    return `${projectId}::${datasetId}`;
  }

  saveDatasetRows(projectId: string, datasetId: string, rows: Record<string, unknown>[]): void {
    this.datasetRows.set(this.rowKey(projectId, datasetId), rows);
  }

  loadDatasetRows(projectId: string, datasetId: string): Record<string, unknown>[] {
    return this.datasetRows.get(this.rowKey(projectId, datasetId)) ?? [];
  }

  deleteDatasetRows(projectId: string, datasetId: string): void {
    this.datasetRows.delete(this.rowKey(projectId, datasetId));
  }

  /**
   * Loads the sample workspace ONCE when a fresh session starts.
   * If the user later deletes sample datasets during the same session,
   * they stay deleted instead of resurrecting on subsequent requests.
   */
  async ensureInitialSampleProject(): Promise<ProjectState | undefined> {
    if (!this.demoInitialized) {
      this.demoInitialized = true;
      return this.createOrResetDemoProject();
    }
    const existing = this.projects.get(DEMO_PROJECT_ID);
    if (existing && existing.datasets.length > 0) {
      await this.ensureEngineLoaded(existing.id);
    }
    return existing;
  }

  async createOrResetDemoProject(): Promise<ProjectState> {
    this.demoInitialized = true;
    const projectId = DEMO_PROJECT_ID;
    const now = new Date().toISOString();
    const seedTables = buildDemoSeedTables();

    // Clear any previous rows belonging to the demo project before reloading
    for (const key of Array.from(this.datasetRows.keys())) {
      if (key.startsWith(`${projectId}::`)) {
        this.datasetRows.delete(key);
      }
    }

    const datasets: DatasetMeta[] = [];
    const tablesWithRows: { meta: DatasetMeta; rows: Record<string, unknown>[] }[] = [];
    const allIssues: DataQualityIssue[] = [];

    for (const seed of seedTables) {
      const datasetId = `ds-demo-${seed.tableName}`;
      const colNames = Object.keys(seed.rows[0] ?? {});
      const profiled = profileDataset(datasetId, seed.tableName, colNames, seed.rows);

      // Attach curated initial AI descriptions on columns
      for (const col of profiled.columns) {
        if (seed.columnDescriptions[col.name]) {
          col.aiDescription = seed.columnDescriptions[col.name];
        }
      }

      const rawBytes = Buffer.byteLength(JSON.stringify(seed.rows), 'utf-8');
      const meta: DatasetMeta = {
        id: datasetId,
        projectId,
        name: seed.displayName,
        tableName: seed.tableName,
        originalFileName: seed.fileName,
        format: 'csv',
        sizeBytes: rawBytes,
        rowCount: seed.rows.length,
        columnCount: profiled.columns.length,
        missingValuesCount: profiled.missingValuesCount,
        duplicateRowsCount: profiled.duplicateRowsCount,
        duplicateColumns: profiled.duplicateColumns,
        qualityScore: profiled.qualityScore,
        status: 'ready',
        isDemo: true,
        uploadedAt: now,
        updatedAt: now,
        aiDescription: seed.aiDescription,
        columns: profiled.columns,
        previewRows: seed.rows.slice(0, 15),
      };

      this.saveDatasetRows(projectId, datasetId, seed.rows);
      datasets.push(meta);
      tablesWithRows.push({ meta, rows: seed.rows });
      allIssues.push(...profiled.issues);
    }

    // Load tables into analytical SQL engine
    await this.engine.loadProjectTables(projectId, tablesWithRows);

    // Discover real statistical relationships via value overlap
    const discovered = discoverRelationships(projectId, tablesWithRows);
    for (const rel of discovered) {
      if (rel.confidence >= 85) {
        rel.status = 'accepted';
      }
    }

    // Generate SQL-grounded baseline insights
    const insights = await generateBaselineInsights(this.engine, projectId, datasets);

    const savedQueries: SavedQuery[] = [
      {
        id: 'sq-top-customers',
        projectId,
        name: 'Top 10 Customers by Revenue',
        description: 'Ranks customers by net order value and order volume across all channels.',
        sql: `SELECT
  c.customer_name,
  c.segment,
  c.region,
  COUNT(o.order_id) AS order_count,
  ROUND(SUM(o.total_amount), 2) AS total_revenue
FROM orders o
JOIN customers c ON o.customer_id = c.customer_id
WHERE o.status != 'Refunded'
GROUP BY c.customer_id, c.customer_name, c.segment, c.region
ORDER BY total_revenue DESC
LIMIT 10`,
        dialect: this.engine.dialect,
        createdAt: now,
      },
      {
        id: 'sq-monthly-trend',
        projectId,
        name: 'Monthly Revenue & Order Trend',
        description: 'Tracks monthly gross order totals, average order value, and order counts across 2026.',
        sql: `SELECT
  substr(order_date, 1, 7) AS month,
  COUNT(*) AS order_count,
  ROUND(SUM(total_amount), 2) AS total_revenue,
  ROUND(AVG(total_amount), 2) AS avg_order_value
FROM orders
GROUP BY month
ORDER BY month ASC`,
        dialect: this.engine.dialect,
        createdAt: now,
      },
      {
        id: 'sq-product-margin',
        projectId,
        name: 'Product Category Profitability',
        description: 'Joins orders with products to calculate revenue, COGS, and gross margin per category.',
        sql: `SELECT
  p.category,
  COUNT(o.order_id) AS orders_placed,
  SUM(o.quantity) AS units_sold,
  ROUND(SUM(o.total_amount), 2) AS net_revenue,
  ROUND(SUM(o.total_amount - (p.cost_price * o.quantity)), 2) AS est_gross_profit
FROM orders o
JOIN products p ON o.product_id = p.product_id
WHERE o.status != 'Refunded'
GROUP BY p.category
ORDER BY net_revenue DESC`,
        dialect: this.engine.dialect,
        createdAt: now,
      },
    ];

    const project: ProjectState = {
      id: projectId,
      name: 'Retail Commerce Demo',
      description: 'Sample workspace with interconnected Customers, Products, Orders, and Payments datasets.',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
      datasets,
      relationships: discovered,
      insights,
      savedQueries,
      chatHistory: [],
      correctionLogs: [],
      erdPositions: {
        payments: { x: 40, y: 170 },
        orders: { x: 440, y: 150 },
        customers: { x: 860, y: 40 },
        products: { x: 860, y: 360 },
      },
      engineInfo: {
        name: this.engine.engineName,
        dialect: this.engine.dialect,
        readOnlyEnforced: true,
        supportedConnectors: this.engine.supportedConnectors,
      },
    };

    this.projects.set(projectId, project);
    this.qualityIssuesCache.set(projectId, allIssues);
    return project;
  }

  /**
   * Removes all sample datasets (isDemo === true) from a project at once,
   * preserving any user-uploaded datasets in the same workspace.
   */
  async deleteAllSampleDatasets(
    projectId: string
  ): Promise<{ project: ProjectState; removedCount: number } | undefined> {
    const project = this.projects.get(projectId);
    if (!project) return undefined;

    const sampleIds = new Set(project.datasets.filter((d) => d.isDemo).map((d) => d.id));
    const sampleTables = new Set(project.datasets.filter((d) => d.isDemo).map((d) => d.tableName));
    const removedCount = sampleIds.size;
    if (removedCount === 0) {
      return { project, removedCount: 0 };
    }

    for (const dsId of sampleIds) {
      this.deleteDatasetRows(projectId, dsId);
    }

    project.datasets = project.datasets.filter((d) => !sampleIds.has(d.id));
    project.relationships = project.relationships.filter(
      (r) => !sampleIds.has(r.sourceDatasetId) && !sampleIds.has(r.targetDatasetId)
    );
    project.savedQueries = project.savedQueries.filter((q) => !SAMPLE_QUERY_IDS.has(q.id));
    for (const table of sampleTables) {
      delete project.erdPositions[table];
    }

    this.invalidateQualityCache(projectId);

    if (project.datasets.length === 0) {
      project.insights = [];
      project.relationships = [];
      project.erdPositions = {};
      project.chatHistory = [];
      this.engine.invalidateProject(projectId);
    } else {
      await this.reloadProjectEngine(projectId);
      await this.refreshStatisticalRelationships(projectId);
      const remainingInsights = await generateBaselineInsights(
        this.engine,
        projectId,
        project.datasets
      );
      project.insights = remainingInsights;
    }

    this.updateProject(project);
    return { project, removedCount };
  }

  listProjects(): ProjectSummary[] {
    return Array.from(this.projects.values())
      .map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        isDemo: p.isDemo,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        datasetCount: p.datasets.length,
        totalRecords: p.datasets.reduce((sum, d) => sum + d.rowCount, 0),
      }))
      .sort((a, b) => (a.isDemo === b.isDemo ? b.updatedAt.localeCompare(a.updatedAt) : a.isDemo ? 1 : -1));
  }

  getProject(projectId: string): ProjectState | undefined {
    return this.projects.get(projectId);
  }

  createProject(name: string, description: string): ProjectState {
    const id = `proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();
    const project: ProjectState = {
      id,
      name: name.trim(),
      description: description.trim() || 'Session-only analytics workspace.',
      isDemo: false,
      createdAt: now,
      updatedAt: now,
      datasets: [],
      relationships: [],
      insights: [],
      savedQueries: [],
      chatHistory: [],
      correctionLogs: [],
      erdPositions: {},
      engineInfo: {
        name: this.engine.engineName,
        dialect: this.engine.dialect,
        readOnlyEnforced: true,
        supportedConnectors: this.engine.supportedConnectors,
      },
    };
    this.projects.set(id, project);
    return project;
  }

  updateProject(project: ProjectState): void {
    project.updatedAt = new Date().toISOString();
    this.projects.set(project.id, project);
  }

  deleteProject(projectId: string): boolean {
    const project = this.projects.get(projectId);
    if (!project) return false;

    for (const ds of project.datasets) {
      this.deleteDatasetRows(projectId, ds.id);
    }
    for (const key of Array.from(this.datasetRows.keys())) {
      if (key.startsWith(`${projectId}::`)) {
        this.datasetRows.delete(key);
      }
    }
    this.qualityIssuesCache.delete(projectId);
    this.engine.invalidateProject(projectId);
    this.projects.delete(projectId);
    return true;
  }

  async ensureEngineLoaded(projectId: string): Promise<void> {
    if (this.engine.hasProjectLoaded(projectId)) return;
    const project = this.projects.get(projectId);
    if (!project || project.datasets.length === 0) return;

    const tables = project.datasets.map((meta) => ({
      meta,
      rows: this.loadDatasetRows(projectId, meta.id),
    }));
    await this.engine.loadProjectTables(projectId, tables);
  }

  async reloadProjectEngine(projectId: string): Promise<void> {
    const project = this.projects.get(projectId);
    if (!project) return;
    if (project.datasets.length === 0) {
      this.engine.invalidateProject(projectId);
      return;
    }
    const tables = project.datasets.map((meta) => ({
      meta,
      rows: this.loadDatasetRows(projectId, meta.id),
    }));
    await this.engine.loadProjectTables(projectId, tables);
  }

  getProjectQualityIssues(projectId: string): DataQualityIssue[] {
    const cached = this.qualityIssuesCache.get(projectId);
    if (cached) return cached;

    const project = this.projects.get(projectId);
    if (!project || project.datasets.length === 0) return [];

    const allIssues: DataQualityIssue[] = [];
    for (const ds of project.datasets) {
      const rows = this.loadDatasetRows(projectId, ds.id);
      if (rows.length > 0) {
        const res = profileDataset(ds.id, ds.tableName, ds.columns.map((c) => c.name), rows);
        allIssues.push(...res.issues);
      }
    }
    this.qualityIssuesCache.set(projectId, allIssues);
    return allIssues;
  }

  invalidateQualityCache(projectId: string): void {
    this.qualityIssuesCache.delete(projectId);
  }

  async getDashboardCharts(projectId: string) {
    const project = this.projects.get(projectId);
    if (!project || project.datasets.length === 0) return [];
    await this.ensureEngineLoaded(projectId);
    return generateAutoDashboardCharts(this.engine, projectId, project.datasets);
  }

  async refreshStatisticalRelationships(projectId: string): Promise<Relationship[]> {
    const project = this.projects.get(projectId);
    if (!project) return [];

    const tables = project.datasets.map((meta) => ({
      meta,
      rows: this.loadDatasetRows(projectId, meta.id),
    }));
    const newlyDiscovered = discoverRelationships(projectId, tables);

    // Preserve user-verified, accepted, rejected, or manual relationships
    const existingById = new Map(project.relationships.map((r) => [r.id, r]));
    const manualRels = project.relationships.filter((r) => r.origin === 'manual');

    const merged: Relationship[] = [];
    for (const rel of newlyDiscovered) {
      const prev = existingById.get(rel.id);
      if (prev) {
        merged.push({
          ...rel,
          status: prev.status,
          origin: prev.origin,
          userExplanation: prev.userExplanation,
          notes: prev.notes,
          aiExplanation: prev.origin === 'ai-assisted' ? prev.aiExplanation : rel.aiExplanation,
        });
      } else {
        merged.push(rel);
      }
    }

    // Re-add manual relationships whose source & target datasets still exist
    const validDsIds = new Set(project.datasets.map((d) => d.id));
    for (const m of manualRels) {
      if (validDsIds.has(m.sourceDatasetId) && validDsIds.has(m.targetDatasetId)) {
        if (!merged.some((x) => x.id === m.id)) {
          merged.push(m);
        }
      }
    }

    project.relationships = merged;
    this.updateProject(project);
    return merged;
  }

  appendCorrectionLog(projectId: string, log: Omit<MetadataCorrectionLog, 'id' | 'projectId' | 'timestamp'>): void {
    const project = this.projects.get(projectId);
    if (!project) return;
    project.correctionLogs.unshift({
      ...log,
      id: `corr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      projectId,
      timestamp: new Date().toISOString(),
    });
    if (project.correctionLogs.length > 100) {
      project.correctionLogs = project.correctionLogs.slice(0, 100);
    }
    this.updateProject(project);
  }

  appendChatMessages(projectId: string, messages: ChatMessage[]): void {
    const project = this.projects.get(projectId);
    if (!project) return;
    project.chatHistory.push(...messages);
    if (project.chatHistory.length > 60) {
      project.chatHistory = project.chatHistory.slice(-60);
    }
    this.updateProject(project);
  }

  addInsights(projectId: string, newInsights: InsightItem[], replaceGemini = false): void {
    const project = this.projects.get(projectId);
    if (!project) return;
    const kept = replaceGemini
      ? project.insights.filter((i) => i.origin !== 'gemini')
      : project.insights;
    const existingIds = new Set(kept.map((i) => i.id));
    const merged = [...newInsights.filter((i) => !existingIds.has(i.id)), ...kept];
    project.insights = merged.slice(0, 20);
    this.updateProject(project);
  }

  /**
   * Permanently releases all in-memory workspaces, rows, and SQLite WASM instances.
   */
  dispose(): void {
    for (const projectId of this.projects.keys()) {
      this.engine.invalidateProject(projectId);
    }
    this.projects.clear();
    this.datasetRows.clear();
    this.qualityIssuesCache.clear();
  }
}

interface SessionEntry {
  store: WorkspaceStore;
  lastAccessedAt: number;
}

/**
 * Isolates ephemeral in-memory WorkspaceStore instances per browser session ID,
 * with automatic idle TTL eviction and explicit teardown when a session ends.
 */
export class SessionStoreManager {
  private sessions = new Map<string, SessionEntry>();
  private initPromises = new Map<string, Promise<WorkspaceStore>>();
  private readonly ttlMs: number;
  private readonly maxSessions: number;
  private sweepTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options?: { ttlMs?: number; maxSessions?: number; sweepIntervalMs?: number }) {
    this.ttlMs = options?.ttlMs ?? 60 * 60 * 1000; // 60 minutes idle expiry
    this.maxSessions = options?.maxSessions ?? 50;
    const sweepMs = options?.sweepIntervalMs ?? 5 * 60 * 1000;
    if (sweepMs > 0) {
      this.sweepTimer = setInterval(() => this.pruneExpired(), sweepMs);
      this.sweepTimer.unref();
    }
  }

  normalizeSessionId(raw: string | undefined | null): string {
    if (typeof raw === 'string') {
      const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
      if (cleaned.length >= 6) {
        return cleaned;
      }
    }
    return 'default-ephemeral-session';
  }

  hasSession(sessionId: string): boolean {
    const id = this.normalizeSessionId(sessionId);
    return this.sessions.has(id);
  }

  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  pruneExpired(now = Date.now()): number {
    let evicted = 0;
    for (const [id, entry] of this.sessions.entries()) {
      if (now - entry.lastAccessedAt > this.ttlMs) {
        entry.store.dispose();
        this.sessions.delete(id);
        evicted++;
      }
    }
    return evicted;
  }

  async getOrCreateSession(rawSessionId: string | undefined | null): Promise<WorkspaceStore> {
    const sessionId = this.normalizeSessionId(rawSessionId);
    const now = Date.now();
    this.pruneExpired(now);

    const existing = this.sessions.get(sessionId);
    if (existing) {
      existing.lastAccessedAt = now;
      return existing.store;
    }

    const inFlight = this.initPromises.get(sessionId);
    if (inFlight) {
      return inFlight;
    }

    const initPromise = (async () => {
      // Evict oldest session if at memory capacity
      if (this.sessions.size >= this.maxSessions) {
        let oldestId: string | null = null;
        let oldestTs = Infinity;
        for (const [id, entry] of this.sessions.entries()) {
          if (entry.lastAccessedAt < oldestTs) {
            oldestTs = entry.lastAccessedAt;
            oldestId = id;
          }
        }
        if (oldestId) {
          this.sessions.get(oldestId)?.store.dispose();
          this.sessions.delete(oldestId);
        }
      }

      const store = new WorkspaceStore();
      await store.ensureInitialSampleProject();
      this.sessions.set(sessionId, { store, lastAccessedAt: Date.now() });
      return store;
    })();

    this.initPromises.set(sessionId, initPromise);
    try {
      return await initPromise;
    } finally {
      this.initPromises.delete(sessionId);
    }
  }

  destroySession(rawSessionId: string | undefined | null): boolean {
    const sessionId = this.normalizeSessionId(rawSessionId);
    const existing = this.sessions.get(sessionId);
    if (!existing) return false;
    existing.store.dispose();
    this.sessions.delete(sessionId);
    return true;
  }

  disposeAll(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
    for (const entry of this.sessions.values()) {
      entry.store.dispose();
    }
    this.sessions.clear();
  }
}
