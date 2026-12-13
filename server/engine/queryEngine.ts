import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import type {
  DashboardChartSpec,
  DatasetMeta,
  InferredColumnType,
  InsightItem,
  SqlExecutionResult,
} from '../../src/types/analytics.ts';
import { quoteIdentifier, validateReadOnlySql } from './sqlGuard.ts';

/**
 * Pluggable Query Engine Adapter interface.
 * Today executes locally via in-memory analytical SQLite/WASM (ANSI SQL),
 * designed so DuckDB, PostgreSQL, or BigQuery adapters can drop in cleanly.
 */
export interface QueryEngineAdapter {
  readonly engineName: string;
  readonly dialect: string;
  readonly supportedConnectors: string[];
  loadProjectTables(
    projectId: string,
    tables: { meta: DatasetMeta; rows: Record<string, unknown>[] }[]
  ): Promise<void>;
  executeReadOnlySql(
    projectId: string,
    sql: string,
    maxRows?: number
  ): Promise<SqlExecutionResult>;
  invalidateProject(projectId: string): void;
}

function mapToSqlColumnType(inferred: InferredColumnType): string {
  switch (inferred) {
    case 'integer':
      return 'INTEGER';
    case 'float':
      return 'REAL';
    case 'boolean':
      return 'INTEGER';
    default:
      return 'TEXT';
  }
}

function coerceSqlValue(val: unknown, colType: InferredColumnType): string | number | null {
  if (val === null || val === undefined || val === '') return null;
  if (colType === 'boolean') {
    if (typeof val === 'boolean') return val ? 1 : 0;
    const s = String(val).toLowerCase().trim();
    return s === 'true' || s === '1' ? 1 : 0;
  }
  if (colType === 'integer' || colType === 'float') {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    const cleaned = String(val).trim().replace(/^[$,£€]/, '').replace(/,/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return String(val);
}

export class LocalAnalyticalEngine implements QueryEngineAdapter {
  readonly engineName = 'SQLite WASM Analytical Engine';
  readonly dialect = 'SQLite / ANSI SQL';
  readonly supportedConnectors = [
    'Local Analytical SQL (Active)',
    'DuckDB (Adapter Ready)',
    'PostgreSQL (Adapter Ready)',
    'BigQuery (Adapter Ready)',
  ];

  private sqlPromise: Promise<SqlJsStatic> | null = null;
  private databases = new Map<string, Database>();

  private async getSql(): Promise<SqlJsStatic> {
    if (!this.sqlPromise) {
      this.sqlPromise = initSqlJs();
    }
    return this.sqlPromise;
  }

  invalidateProject(projectId: string): void {
    const existing = this.databases.get(projectId);
    if (existing) {
      try {
        existing.close();
      } catch {
        // Ignore close errors
      }
      this.databases.delete(projectId);
    }
  }

  hasProjectLoaded(projectId: string): boolean {
    return this.databases.has(projectId);
  }

  async loadProjectTables(
    projectId: string,
    tables: { meta: DatasetMeta; rows: Record<string, unknown>[] }[]
  ): Promise<void> {
    this.invalidateProject(projectId);
    const SQL = await this.getSql();
    const db = new SQL.Database();

    for (const { meta, rows } of tables) {
      if (meta.columns.length === 0) continue;

      const colDefs = meta.columns.map((c) => {
        const effType = c.userCorrectedType ?? c.aiInferredType ?? c.originalType;
        return `${quoteIdentifier(c.name)} ${mapToSqlColumnType(effType)}`;
      });

      const createStmt = `CREATE TABLE ${quoteIdentifier(meta.tableName)} (${colDefs.join(', ')});`;
      db.run(createStmt);

      if (rows.length > 0) {
        const placeholders = meta.columns.map(() => '?').join(', ');
        const colNames = meta.columns.map((c) => quoteIdentifier(c.name)).join(', ');
        const insertSql = `INSERT INTO ${quoteIdentifier(meta.tableName)} (${colNames}) VALUES (${placeholders});`;

        db.run('BEGIN TRANSACTION;');
        const stmt = db.prepare(insertSql);
        try {
          for (const row of rows) {
            const values = meta.columns.map((c) => {
              const effType = c.userCorrectedType ?? c.aiInferredType ?? c.originalType;
              return coerceSqlValue(row[c.name], effType);
            });
            stmt.run(values);
          }
          db.run('COMMIT;');
        } catch (err) {
          db.run('ROLLBACK;');
          throw err;
        } finally {
          stmt.free();
        }
      }
    }

    this.databases.set(projectId, db);
  }

  async executeReadOnlySql(
    projectId: string,
    rawSql: string,
    maxRows = 1000
  ): Promise<SqlExecutionResult> {
    const validation = validateReadOnlySql(rawSql);
    if (!validation.valid || !validation.sanitizedSql) {
      throw new Error(validation.error ?? 'Invalid SQL statement.');
    }

    const db = this.databases.get(projectId);
    if (!db) {
      throw new Error('No analytical tables are loaded for this project yet. Upload a dataset first.');
    }

    const start = performance.now();
    let resultSets: { columns: string[]; values: (string | number | null | Uint8Array)[][] }[];
    try {
      resultSets = db.exec(validation.sanitizedSql);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'SQL execution failed.';
      throw new Error(`SQL Error: ${message}`);
    }
    const executionTimeMs = Number((performance.now() - start).toFixed(2));

    if (!resultSets || resultSets.length === 0) {
      return {
        columns: [],
        rows: [],
        rowCount: 0,
        truncated: false,
        executionTimeMs,
        dialect: this.dialect,
        sql: validation.sanitizedSql,
      };
    }

    const first = resultSets[0];
    const totalRows = first.values.length;
    const truncated = totalRows > maxRows;
    const slicedValues = truncated ? first.values.slice(0, maxRows) : first.values;

    const rows: Record<string, unknown>[] = slicedValues.map((valRow) => {
      const obj: Record<string, unknown> = {};
      first.columns.forEach((col, idx) => {
        const v = valRow[idx];
        obj[col] = v instanceof Uint8Array ? '[binary]' : v;
      });
      return obj;
    });

    return {
      columns: first.columns,
      rows,
      rowCount: rows.length,
      totalRowsBeforeLimit: totalRows,
      truncated,
      executionTimeMs,
      dialect: this.dialect,
      sql: validation.sanitizedSql,
    };
  }
}

/**
 * Automatically selects and queries appropriate interactive charts based on
 * the actual column types and distributions across project datasets.
 */
export async function generateAutoDashboardCharts(
  engine: LocalAnalyticalEngine,
  projectId: string,
  datasets: DatasetMeta[]
): Promise<DashboardChartSpec[]> {
  const charts: DashboardChartSpec[] = [];
  if (datasets.length === 0) return charts;

  // Prefer transactional / largest dataset first for primary trend & category charts
  const sortedDatasets = [...datasets].sort((a, b) => b.rowCount - a.rowCount);

  for (const ds of sortedDatasets) {
    if (charts.length >= 6) break;

    const dateCols = ds.columns.filter((c) => {
      const t = c.userCorrectedType ?? c.aiInferredType ?? c.originalType;
      return t === 'date' || t === 'datetime';
    });
    const numericCols = ds.columns.filter((c) => {
      const t = c.userCorrectedType ?? c.aiInferredType ?? c.originalType;
      return (t === 'float' || t === 'integer') && !c.isPrimaryKeyCandidate && !/id$/i.test(c.name);
    });
    const categoricalCols = ds.columns.filter((c) => {
      const t = c.userCorrectedType ?? c.aiInferredType ?? c.originalType;
      return t === 'string' && c.uniqueCount >= 2 && c.uniqueCount <= 15 && !c.isPrimaryKeyCandidate;
    });

    // Prioritize total/revenue/amount columns before unit price
    const primaryMetric =
      numericCols.find((c) => /(total_amount|revenue|sales|amount_paid|net_amount)/i.test(c.name)) ??
      numericCols.find((c) => /(total|amount|paid)/i.test(c.name)) ??
      numericCols.find((c) => /(price|cost|value)/i.test(c.name)) ??
      numericCols[0];

    // 1. Time-series trend chart (Date + Numeric)
    if (dateCols.length > 0 && primaryMetric && charts.length < 6) {
      const dateCol = dateCols[0];
      const sql = `SELECT substr(${quoteIdentifier(dateCol.name)}, 1, 7) AS period, ROUND(SUM(${quoteIdentifier(primaryMetric.name)}), 2) AS total_value, COUNT(*) AS record_count FROM ${quoteIdentifier(ds.tableName)} WHERE ${quoteIdentifier(dateCol.name)} IS NOT NULL GROUP BY period ORDER BY period ASC LIMIT 24`;
      try {
        const res = await engine.executeReadOnlySql(projectId, sql);
        if (res.rows.length >= 2) {
          charts.push({
            id: `chart-trend-${ds.tableName}-${primaryMetric.name}`,
            title: `${formatLabel(primaryMetric.name)} Over Time`,
            subtitle: `Monthly aggregation from ${ds.tableName} (${res.rows.length} periods)`,
            chartType: 'area',
            xKey: 'period',
            yKey: 'total_value',
            yLabel: formatLabel(primaryMetric.name),
            datasetTable: ds.tableName,
            sql,
            data: res.rows,
            rationale: `Selected area trend chart because "${dateCol.name}" is temporal and "${primaryMetric.name}" is continuous numeric.`,
          });
        }
      } catch {
        // Skip if query fails
      }
    }

    // 2. Category breakdown Bar chart (Categorical + Numeric)
    if (categoricalCols.length > 0 && primaryMetric && charts.length < 6) {
      const catCol = categoricalCols[0];
      const sql = `SELECT COALESCE(${quoteIdentifier(catCol.name)}, 'Unknown') AS category, ROUND(SUM(${quoteIdentifier(primaryMetric.name)}), 2) AS total_value, COUNT(*) AS record_count FROM ${quoteIdentifier(ds.tableName)} GROUP BY category ORDER BY total_value DESC LIMIT 10`;
      try {
        const res = await engine.executeReadOnlySql(projectId, sql);
        if (res.rows.length >= 2) {
          charts.push({
            id: `chart-cat-${ds.tableName}-${catCol.name}`,
            title: `${formatLabel(primaryMetric.name)} by ${formatLabel(catCol.name)}`,
            subtitle: `Grouped totals from ${ds.tableName}`,
            chartType: 'bar',
            xKey: 'category',
            yKey: 'total_value',
            yLabel: formatLabel(primaryMetric.name),
            datasetTable: ds.tableName,
            sql,
            data: res.rows,
            rationale: `Selected bar chart to compare "${primaryMetric.name}" across ${res.rows.length} discrete "${catCol.name}" groups.`,
          });
        }
      } catch {
        // Skip
      }
    }

    // 3. Distribution Pie chart (Second categorical column or count distribution)
    if (categoricalCols.length > 0 && charts.length < 6) {
      const catCol = categoricalCols.length > 1 ? categoricalCols[1] : categoricalCols[0];
      const alreadyUsed = charts.some((ch) => ch.id === `chart-cat-${ds.tableName}-${catCol.name}`);
      if (!alreadyUsed || categoricalCols.length === 1) {
        const sql = `SELECT COALESCE(${quoteIdentifier(catCol.name)}, 'Unknown') AS label, COUNT(*) AS count_value FROM ${quoteIdentifier(ds.tableName)} GROUP BY label ORDER BY count_value DESC LIMIT 8`;
        try {
          const res = await engine.executeReadOnlySql(projectId, sql);
          if (res.rows.length >= 2 && res.rows.length <= 8) {
            charts.push({
              id: `chart-pie-${ds.tableName}-${catCol.name}`,
              title: `${formatLabel(ds.tableName)} Share by ${formatLabel(catCol.name)}`,
              subtitle: `Record composition in ${ds.tableName}`,
              chartType: 'pie',
              xKey: 'label',
              yKey: 'count_value',
              yLabel: 'Records',
              datasetTable: ds.tableName,
              sql,
              data: res.rows,
              rationale: `Selected proportion chart for low-cardinality categorical column "${catCol.name}" (${res.rows.length} groups).`,
            });
          }
        } catch {
          // Skip
        }
      }
    }

    // 4. Scatter correlation chart if 2+ numeric columns exist
    if (numericCols.length >= 2 && charts.length < 6) {
      const xCol = numericCols[0];
      const yCol = numericCols[1];
      const sql = `SELECT ${quoteIdentifier(xCol.name)} AS x_val, ${quoteIdentifier(yCol.name)} AS y_val FROM ${quoteIdentifier(ds.tableName)} WHERE ${quoteIdentifier(xCol.name)} IS NOT NULL AND ${quoteIdentifier(yCol.name)} IS NOT NULL LIMIT 150`;
      try {
        const res = await engine.executeReadOnlySql(projectId, sql);
        if (res.rows.length >= 5) {
          charts.push({
            id: `chart-scatter-${ds.tableName}-${xCol.name}-${yCol.name}`,
            title: `${formatLabel(xCol.name)} vs ${formatLabel(yCol.name)}`,
            subtitle: `Numeric relationship sample (${res.rows.length} records) in ${ds.tableName}`,
            chartType: 'scatter',
            xKey: 'x_val',
            yKey: 'y_val',
            yLabel: formatLabel(yCol.name),
            datasetTable: ds.tableName,
            sql,
            data: res.rows,
            rationale: `Selected scatter plot to reveal correlation and outliers between numeric columns "${xCol.name}" and "${yCol.name}".`,
          });
        }
      } catch {
        // Skip
      }
    }
  }

  return charts.slice(0, 4);
}

/**
 * Generates deterministic, SQL-grounded baseline insights directly from dataset profiles
 * and real query aggregates. Gemini can subsequently augment these with deeper semantic insights.
 */
export async function generateBaselineInsights(
  engine: LocalAnalyticalEngine,
  projectId: string,
  datasets: DatasetMeta[]
): Promise<InsightItem[]> {
  const insights: InsightItem[] = [];
  const now = new Date().toISOString();

  for (const ds of datasets) {
    // 1. Outlier detection insight
    const outlierCol = ds.columns.find((c) => c.outlierCount > 0);
    if (outlierCol) {
      insights.push({
        id: `ins-outlier-${ds.tableName}-${outlierCol.name}`,
        projectId,
        title: `${outlierCol.outlierCount} statistical outlier${outlierCol.outlierCount === 1 ? '' : 's'} in ${ds.tableName}.${outlierCol.name}`,
        category: 'outlier',
        severity: 'warning',
        summary: `Column "${outlierCol.name}" has a median of ${outlierCol.median?.toLocaleString()} and mean of ${outlierCol.mean?.toLocaleString()}, but peaks at ${outlierCol.max?.toLocaleString()}, flagging ${outlierCol.outlierCount} extreme record${outlierCol.outlierCount === 1 ? '' : 's'}.`,
        derivation: `Computed via interquartile range (IQR) profiling across ${ds.rowCount} rows (threshold > 2.5× IQR from Q1/Q3).`,
        datasetsUsed: [ds.tableName],
        columnsUsed: [outlierCol.name],
        metricLabel: 'Max Observed',
        metricValue: String(outlierCol.max ?? ''),
        origin: 'statistical',
        createdAt: now,
      });
    }

    // 2. Duplicate rows / missing values quality insight
    if (ds.duplicateRowsCount > 0 || ds.missingValuesCount > 0) {
      const mostMissing = [...ds.columns].sort((a, b) => b.missingCount - a.missingCount)[0];
      insights.push({
        id: `ins-quality-${ds.tableName}`,
        projectId,
        title: `Data hygiene findings in ${ds.tableName} (${ds.qualityScore}/100 score)`,
        category: 'quality',
        severity: ds.qualityScore < 85 ? 'warning' : 'info',
        summary: `Detected ${ds.missingValuesCount} missing cell${ds.missingValuesCount === 1 ? '' : 's'} and ${ds.duplicateRowsCount} duplicate row${ds.duplicateRowsCount === 1 ? '' : 's'}.${mostMissing && mostMissing.missingCount > 0 ? ` Highest sparsity is in "${mostMissing.name}" (${mostMissing.missingPct}% null).` : ''}`,
        derivation: `Derived from full-table column completeness scan and exact row-hash deduplication across ${ds.rowCount} records.`,
        datasetsUsed: [ds.tableName],
        columnsUsed: mostMissing ? [mostMissing.name] : [],
        metricLabel: 'Quality Score',
        metricValue: `${ds.qualityScore}/100`,
        origin: 'statistical',
        createdAt: now,
      });
    }

    // 3. Top concentration pattern
    const catCol = ds.columns.find((c) => {
      const t = c.userCorrectedType ?? c.aiInferredType ?? c.originalType;
      return t === 'string' && c.uniqueCount >= 2 && c.uniqueCount <= 12 && c.topValues.length >= 2;
    });
    const numCol =
      ds.columns.find((c) => {
        const t = c.userCorrectedType ?? c.aiInferredType ?? c.originalType;
        return (t === 'float' || t === 'integer') && /(total_amount|revenue|sales|amount_paid|total|amount)/i.test(c.name);
      }) ??
      ds.columns.find((c) => {
        const t = c.userCorrectedType ?? c.aiInferredType ?? c.originalType;
        return (t === 'float' || t === 'integer') && /(price|cost|paid)/i.test(c.name);
      });

    if (catCol && numCol) {
      try {
        const sql = `SELECT COALESCE(${quoteIdentifier(catCol.name)}, 'Unknown') AS grp, ROUND(SUM(${quoteIdentifier(numCol.name)}), 2) AS total_val FROM ${quoteIdentifier(ds.tableName)} GROUP BY grp ORDER BY total_val DESC`;
        const res = await engine.executeReadOnlySql(projectId, sql);
        if (res.rows.length >= 2) {
          const grandTotal = res.rows.reduce((s, r) => s + Number(r.total_val ?? 0), 0);
          const top = res.rows[0];
          const topShare = grandTotal > 0 ? ((Number(top.total_val) / grandTotal) * 100).toFixed(1) : '0';
          insights.push({
            id: `ins-pattern-${ds.tableName}-${catCol.name}`,
            projectId,
            title: `"${top.grp}" leads ${formatLabel(numCol.name)} in ${ds.tableName}`,
            category: 'business',
            severity: 'positive',
            summary: `Segment "${top.grp}" accounts for ${topShare}% (${Number(top.total_val).toLocaleString()}) of total ${formatLabel(numCol.name)} across ${res.rows.length} ${formatLabel(catCol.name)} groups.`,
            derivation: `Executed SQL aggregation: SUM(${numCol.name}) GROUP BY ${catCol.name} over ${ds.rowCount} records.`,
            datasetsUsed: [ds.tableName],
            columnsUsed: [catCol.name, numCol.name],
            metricLabel: 'Top Segment Share',
            metricValue: `${topShare}%`,
            origin: 'statistical',
            createdAt: now,
          });
        }
      } catch {
        // Ignore query error
      }
    }
  }

  // Deduplicate and return top 6 crisp insights
  return insights.slice(0, 6);
}

function formatLabel(raw: string): string {
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}
