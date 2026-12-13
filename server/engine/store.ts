import fs from 'fs';
import path from 'path';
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
} from '../../src/types/analytics';
import { buildDemoSeedTables } from './demoData';
import { profileDataset } from './profiler';
import { discoverRelationships } from './relationshipDetector';
import {
  generateAutoDashboardCharts,
  generateBaselineInsights,
  LocalAnalyticalEngine,
} from './queryEngine';

const DATA_ROOT = path.resolve(process.cwd(), '.datamind-data');
const PROJECTS_DIR = path.join(DATA_ROOT, 'projects');
const ROWS_DIR = path.join(DATA_ROOT, 'rows');

function ensureDirs(): void {
  fs.mkdirSync(PROJECTS_DIR, { recursive: true });
  fs.mkdirSync(ROWS_DIR, { recursive: true });
}

/**
 * Path confinement helper to prevent directory traversal on project/dataset IDs.
 */
function safeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned) {
    throw new Error('Invalid identifier.');
  }
  return cleaned;
}

function resolveConfinedPath(baseDir: string, fileName: string): string {
  const resolved = path.resolve(baseDir, fileName);
  const normalizedBase = path.resolve(baseDir);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Access denied: invalid file path.');
  }
  return resolved;
}

export class WorkspaceStore {
  readonly engine = new LocalAnalyticalEngine();
  private projects = new Map<string, ProjectState>();
  private qualityIssuesCache = new Map<string, DataQualityIssue[]>();

  constructor() {
    ensureDirs();
    this.loadAllFromDisk();
  }

  private loadAllFromDisk(): void {
    try {
      const files = fs.readdirSync(PROJECTS_DIR).filter((f) => f.endsWith('.json'));
      for (const file of files) {
        const fullPath = resolveConfinedPath(PROJECTS_DIR, file);
        const raw = fs.readFileSync(fullPath, 'utf-8');
        const parsed = JSON.parse(raw) as ProjectState;
        if (parsed && parsed.id) {
          this.projects.set(parsed.id, parsed);
        }
      }
    } catch {
      // Directory empty or fresh start
    }
  }

  private saveProjectToDisk(project: ProjectState): void {
    ensureDirs();
    const id = safeId(project.id);
    const filePath = resolveConfinedPath(PROJECTS_DIR, `${id}.json`);
    fs.writeFileSync(filePath, JSON.stringify(project, null, 2), 'utf-8');
  }

  saveDatasetRows(projectId: string, datasetId: string, rows: Record<string, unknown>[]): void {
    ensureDirs();
    const filePath = resolveConfinedPath(ROWS_DIR, `${safeId(projectId)}__${safeId(datasetId)}.json`);
    fs.writeFileSync(filePath, JSON.stringify(rows), 'utf-8');
  }

  loadDatasetRows(projectId: string, datasetId: string): Record<string, unknown>[] {
    try {
      const filePath = resolveConfinedPath(ROWS_DIR, `${safeId(projectId)}__${safeId(datasetId)}.json`);
      if (!fs.existsSync(filePath)) return [];
      const raw = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(raw) as Record<string, unknown>[];
    } catch {
      return [];
    }
  }

  deleteDatasetRows(projectId: string, datasetId: string): void {
    try {
      const filePath = resolveConfinedPath(ROWS_DIR, `${safeId(projectId)}__${safeId(datasetId)}.json`);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Ignore
    }
  }

  async ensureDemoProject(): Promise<ProjectState> {
    const existing = this.projects.get('demo-retail-commerce');
    if (existing && existing.datasets.length > 0) {
      await this.ensureEngineLoaded(existing.id);
      return existing;
    }
    return this.createOrResetDemoProject();
  }

  async createOrResetDemoProject(): Promise<ProjectState> {
    const projectId = 'demo-retail-commerce';
    const now = new Date().toISOString();
    const seedTables = buildDemoSeedTables();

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
    // Mark primary high-confidence FK relationships as accepted in the sample workspace so the ERD is populated immediately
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
    this.saveProjectToDisk(project);
    return project;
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
      description: description.trim() || 'Custom analytics workspace.',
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
    this.saveProjectToDisk(project);
    return project;
  }

  updateProject(project: ProjectState): void {
    project.updatedAt = new Date().toISOString();
    this.projects.set(project.id, project);
    this.saveProjectToDisk(project);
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
    if (!project) return [];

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
}
