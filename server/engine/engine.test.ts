import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { validateReadOnlySql, sanitizeTableName } from './sqlGuard.ts';
import { parseDatasetBuffer } from './fileParser.ts';
import { profileDataset } from './profiler.ts';
import { discoverRelationships } from './relationshipDetector.ts';
import { LocalAnalyticalEngine } from './queryEngine.ts';
import { buildDemoSeedTables } from './demoData.ts';
import { SessionStoreManager } from './store.ts';
import type { DatasetMeta } from '../../src/types/analytics.ts';

test('sqlGuard permits valid SELECT and WITH read-only queries', () => {
  const r1 = validateReadOnlySql('SELECT customer_id, SUM(total_amount) FROM orders GROUP BY customer_id;');
  assert.equal(r1.valid, true);
  assert.ok(r1.sanitizedSql && !r1.sanitizedSql.endsWith(';'));

  const r2 = validateReadOnlySql(`
    WITH top_orders AS (
      SELECT customer_id, total_amount FROM orders WHERE status != 'Refunded'
    )
    SELECT * FROM top_orders LIMIT 10
  `);
  assert.equal(r2.valid, true);

  // String literal containing DROP should not falsely fail
  const r3 = validateReadOnlySql("SELECT * FROM orders WHERE status = 'DROP_SHIPPED'");
  assert.equal(r3.valid, true);
});

test('sqlGuard blocks destructive DDL/DML and stacked multi-statement injection', () => {
  assert.equal(validateReadOnlySql('DROP TABLE orders').valid, false);
  assert.equal(validateReadOnlySql('DELETE FROM customers WHERE 1=1').valid, false);
  assert.equal(validateReadOnlySql('SELECT * FROM orders; DROP TABLE orders;').valid, false);
  assert.equal(validateReadOnlySql('PRAGMA table_info(orders)').valid, false);
  assert.equal(validateReadOnlySql('UPDATE orders SET total_amount = 0').valid, false);
  assert.equal(validateReadOnlySql('   ').valid, false);
});

test('sanitizeTableName creates safe unique SQL identifiers', () => {
  const existing = new Set(['sales_2026']);
  assert.equal(sanitizeTableName('Sales 2026.csv', existing), 'sales_2026_2');
  assert.equal(sanitizeTableName('2026-Q1.xlsx', new Set()), 'dataset_2026_q1');
});

test('fileParser parses CSV, JSON, XML, and XLSX buffers accurately', async () => {
  const csvBuf = Buffer.from('id,name,amount\n1,Alpha,120.5\n2,Beta,240.0\n', 'utf-8');
  const csvRes = await parseDatasetBuffer(csvBuf, 'invoices.csv');
  assert.equal(csvRes.format, 'csv');
  assert.deepEqual(csvRes.columns, ['id', 'name', 'amount']);
  assert.equal(csvRes.rows.length, 2);
  assert.equal(csvRes.rows[0].amount, 120.5);

  const jsonBuf = Buffer.from(
    JSON.stringify({ records: [{ sku: 'A1', qty: 5 }, { sku: 'A2', qty: 9 }] }),
    'utf-8'
  );
  const jsonRes = await parseDatasetBuffer(jsonBuf, 'inventory.json');
  assert.equal(jsonRes.format, 'json');
  assert.equal(jsonRes.rows.length, 2);
  assert.equal(jsonRes.rows[1].sku, 'A2');

  const xmlBuf = Buffer.from(
    '<root><item><code_id>X1</code_id><price>15</price></item><item><code_id>X2</code_id><price>25</price></item></root>',
    'utf-8'
  );
  const xmlRes = await parseDatasetBuffer(xmlBuf, 'catalog.xml');
  assert.equal(xmlRes.format, 'xml');
  assert.equal(xmlRes.rows.length, 2);
  assert.equal(xmlRes.rows[0].code_id, 'X1');

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet([
    { region: 'EMEA', revenue: 5000 },
    { region: 'APAC', revenue: 7200 },
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const xlsxRes = await parseDatasetBuffer(xlsxBuf, 'regions.xlsx');
  assert.equal(xlsxRes.format, 'xlsx');
  assert.equal(xlsxRes.rows.length, 2);
  assert.equal(xlsxRes.rows[1].revenue, 7200);
});

test('profiler detects missing values, duplicates, invalid emails, and outliers', () => {
  const rows = [
    { id: 1, email: 'a@test.com', amount: 100 },
    { id: 2, email: 'b@test.com', amount: 110 },
    { id: 3, email: null, amount: 105 },
    { id: 4, email: 'bad-email', amount: 108 },
    { id: 5, email: 'c@test.com', amount: 112 },
    { id: 6, email: 'd@test.com', amount: 102 },
    { id: 7, email: 'e@test.com', amount: 107 },
    { id: 8, email: 'f@test.com', amount: 109 },
    { id: 9, email: 'g@test.com', amount: 111 },
    { id: 10, email: 'h@test.com', amount: 9500 }, // Extreme outlier
    { id: 1, email: 'a@test.com', amount: 100 }, // Exact duplicate
  ];

  const res = profileDataset('ds-test', 'test_tx', ['id', 'email', 'amount'], rows);
  assert.equal(res.duplicateRowsCount, 1);
  assert.equal(res.missingValuesCount, 1);
  const emailCol = res.columns.find((c) => c.name === 'email')!;
  assert.equal(emailCol.originalType, 'email');
  assert.equal(emailCol.invalidFormatCount, 1);
  const amountCol = res.columns.find((c) => c.name === 'amount')!;
  assert.ok(amountCol.outlierCount >= 1);
  assert.ok(res.qualityScore < 100 && res.qualityScore > 50);
});

test('relationshipDetector discovers interconnected demo relationships via actual value overlap', () => {
  const seeds = buildDemoSeedTables();
  const tables = seeds.map((s) => {
    const colNames = Object.keys(s.rows[0]);
    const prof = profileDataset(`ds-${s.tableName}`, s.tableName, colNames, s.rows);
    const meta: DatasetMeta = {
      id: `ds-${s.tableName}`,
      projectId: 'test',
      name: s.displayName,
      tableName: s.tableName,
      originalFileName: s.fileName,
      format: 'csv',
      sizeBytes: 1000,
      rowCount: s.rows.length,
      columnCount: prof.columns.length,
      missingValuesCount: prof.missingValuesCount,
      duplicateRowsCount: prof.duplicateRowsCount,
      duplicateColumns: prof.duplicateColumns,
      qualityScore: prof.qualityScore,
      status: 'ready',
      isDemo: true,
      uploadedAt: '',
      updatedAt: '',
      columns: prof.columns,
      previewRows: [],
    };
    return { meta, rows: s.rows };
  });

  const rels = discoverRelationships('test', tables);
  assert.ok(
    rels.some((r) => r.sourceTable === 'orders' && r.targetTable === 'customers' && r.sourceColumn === 'customer_id'),
    'Expected orders.customer_id -> customers.customer_id'
  );
  assert.ok(
    rels.some((r) => r.sourceTable === 'orders' && r.targetTable === 'products' && r.sourceColumn === 'product_id'),
    'Expected orders.product_id -> products.product_id'
  );
  assert.ok(
    rels.some((r) => r.sourceTable === 'payments' && r.targetTable === 'orders' && r.sourceColumn === 'order_id'),
    'Expected payments.order_id -> orders.order_id'
  );
});

test('LocalAnalyticalEngine executes real analytical SQL joins and aggregations', async () => {
  const engine = new LocalAnalyticalEngine();
  const seeds = buildDemoSeedTables();
  const tables = seeds.map((s) => {
    const colNames = Object.keys(s.rows[0]);
    const prof = profileDataset(`ds-${s.tableName}`, s.tableName, colNames, s.rows);
    const meta: DatasetMeta = {
      id: `ds-${s.tableName}`,
      projectId: 'p1',
      name: s.displayName,
      tableName: s.tableName,
      originalFileName: s.fileName,
      format: 'csv',
      sizeBytes: 1000,
      rowCount: s.rows.length,
      columnCount: prof.columns.length,
      missingValuesCount: prof.missingValuesCount,
      duplicateRowsCount: prof.duplicateRowsCount,
      duplicateColumns: prof.duplicateColumns,
      qualityScore: prof.qualityScore,
      status: 'ready',
      isDemo: true,
      uploadedAt: '',
      updatedAt: '',
      columns: prof.columns,
      previewRows: [],
    };
    return { meta, rows: s.rows };
  });

  await engine.loadProjectTables('p1', tables);
  const res = await engine.executeReadOnlySql(
    'p1',
    `SELECT c.region, COUNT(o.order_id) AS orders_count, ROUND(SUM(o.total_amount), 2) AS revenue
     FROM orders o
     JOIN customers c ON o.customer_id = c.customer_id
     GROUP BY c.region
     ORDER BY revenue DESC`
  );

  assert.equal(res.columns.length, 3);
  assert.equal(res.rows.length, 4);
  assert.ok(Number(res.rows[0].revenue) > 0);

  await assert.rejects(() => engine.executeReadOnlySql('p1', 'DROP TABLE orders'), /blocked|read-only/i);
});

test('SessionStoreManager isolates sessions strictly in memory with zero disk persistence and wipes all data on destroy', async () => {
  const manager = new SessionStoreManager({ ttlMs: 10_000, sweepIntervalMs: 0 });
  try {
    const storeA = await manager.getOrCreateSession('sess-alpha-111');
    const storeB = await manager.getOrCreateSession('sess-beta-222');

    // Fresh sessions start with only the sample workspace
    assert.equal(storeA.listProjects().length, 1);
    assert.equal(storeA.listProjects()[0].id, 'demo-retail-commerce');
    assert.equal(storeB.listProjects().length, 1);

    // Mutate Session A with two custom workspaces and dataset rows
    const customProj = storeA.createProject('Secret Session A', 'Transient workspace');
    const customProj2 = storeA.createProject('Temp Workspace 2', 'Second transient workspace');
    storeA.saveDatasetRows(customProj.id, 'ds-custom', [{ id: 1, val: 'ephemeral' }]);
    storeA.saveDatasetRows(customProj2.id, 'ds-custom-2', [{ id: 2, val: 'ephemeral-2' }]);
    assert.equal(storeA.listProjects().length, 3);

    // Individual workspace deletion frees workspace & its rows immediately
    assert.equal(storeA.deleteProject(customProj2.id), true);
    assert.equal(storeA.listProjects().length, 2);
    assert.equal(storeA.loadDatasetRows(customProj2.id, 'ds-custom-2').length, 0);

    // Session B must not see Session A's workspaces
    assert.equal(storeB.listProjects().length, 1);

    // Zero disk persistence: .datamind-data directory must never be created
    assert.equal(fs.existsSync(path.resolve(process.cwd(), '.datamind-data')), false);

    // Destroy Session A: all remaining workspaces and rows are permanently removed
    const destroyed = manager.destroySession('sess-alpha-111');
    assert.equal(destroyed, true);
    assert.equal(manager.hasSession('sess-alpha-111'), false);
    assert.equal(storeA.listProjects().length, 0);
    assert.equal(storeA.loadDatasetRows(customProj.id, 'ds-custom').length, 0);

    // Reopening a session starts clean with ONLY the sample workspace
    const storeAFresh = await manager.getOrCreateSession('sess-alpha-111');
    assert.equal(storeAFresh.listProjects().length, 1);
    assert.equal(storeAFresh.listProjects()[0].id, 'demo-retail-commerce');
  } finally {
    manager.disposeAll();
  }
});

test('deleteAllSampleDatasets removes all sample datasets at once without resurrecting them and preserves user datasets', async () => {
  const manager = new SessionStoreManager({ ttlMs: 60_000, sweepIntervalMs: 0 });
  try {
    const store = await manager.getOrCreateSession('sess-sample-del-333');
    const demo = store.getProject('demo-retail-commerce');
    assert.ok(demo);
    assert.equal(demo.datasets.length, 4);

    // Delete all 4 sample datasets at once
    const result = await store.deleteAllSampleDatasets('demo-retail-commerce');
    assert.ok(result);
    assert.equal(result.removedCount, 4);
    assert.equal(result.project.datasets.length, 0);
    assert.equal(result.project.relationships.length, 0);
    assert.equal(result.project.insights.length, 0);
    assert.equal(result.project.savedQueries.length, 0);
    assert.equal(store.engine.hasProjectLoaded('demo-retail-commerce'), false);

    // Subsequent ensureInitialSampleProject call in the same session MUST NOT resurrect deleted sample data
    const afterCheck = await store.ensureInitialSampleProject();
    assert.ok(afterCheck);
    assert.equal(afterCheck.datasets.length, 0);

    // Reloading sample data explicitly works, and deleting sample data preserves a user-uploaded dataset
    await store.createOrResetDemoProject();
    const refreshed = store.getProject('demo-retail-commerce')!;
    const userRows = [{ sku: 'U-1', revenue: 420 }];
    const userProf = profileDataset('ds-user-1', 'user_sales', ['sku', 'revenue'], userRows);
    const userMeta: DatasetMeta = {
      id: 'ds-user-1',
      projectId: 'demo-retail-commerce',
      name: 'User Sales',
      tableName: 'user_sales',
      originalFileName: 'user_sales.csv',
      format: 'csv',
      sizeBytes: 64,
      rowCount: 1,
      columnCount: 2,
      missingValuesCount: 0,
      duplicateRowsCount: 0,
      duplicateColumns: [],
      qualityScore: 100,
      status: 'ready',
      isDemo: false,
      uploadedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      columns: userProf.columns,
      previewRows: userRows,
    };
    refreshed.datasets.push(userMeta);
    store.saveDatasetRows('demo-retail-commerce', userMeta.id, userRows);
    await store.reloadProjectEngine('demo-retail-commerce');

    const partialResult = await store.deleteAllSampleDatasets('demo-retail-commerce');
    assert.ok(partialResult);
    assert.equal(partialResult.removedCount, 4);
    assert.equal(partialResult.project.datasets.length, 1);
    assert.equal(partialResult.project.datasets[0].id, 'ds-user-1');

    // User table remains queryable in SQL engine
    const sqlRes = await store.engine.executeReadOnlySql(
      'demo-retail-commerce',
      'SELECT COUNT(*) AS cnt FROM user_sales'
    );
    assert.equal(sqlRes.rows[0].cnt, 1);
  } finally {
    manager.disposeAll();
  }
});

