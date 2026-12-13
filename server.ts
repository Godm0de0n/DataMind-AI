import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import path from 'path';
import type {
  ChatMessage,
  DatasetMeta,
  InferredColumnType,
  Relationship,
  RelationshipCardinality,
  RelationshipStatus,
  SavedQuery,
} from './src/types/analytics.ts';
import { parseDatasetBuffer } from './server/engine/fileParser.ts';
import { profileDataset } from './server/engine/profiler.ts';
import { generateBaselineInsights } from './server/engine/queryEngine.ts';
import { sanitizeTableName } from './server/engine/sqlGuard.ts';
import { SessionStoreManager, type WorkspaceStore } from './server/engine/store.ts';
import {
  enhanceRelationshipsWithGemini,
  explainSqlQuery,
  generateGeminiInsights,
  generateQualityRecommendations,
  interpretDatasetSchema,
  interpretUserCorrection,
  naturalLanguageToSql,
  normalizeChatChartConfig,
  planDataChatQuery,
  suggestSqlFix,
  synthesizeGroundedAnswer,
} from './server/services/geminiService.ts';

const PORT = Number(process.env.PORT || 3000);
const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB per file
const ALLOWED_EXTENSIONS = new Set(['csv', 'tsv', 'json', 'ndjson', 'jsonl', 'xml', 'xlsx', 'xls', 'parquet']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 10,
  },
  fileFilter: (_req, file, cb) => {
    const ext = file.originalname.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(new Error(`Unsupported file extension ".${ext}". Allowed: CSV, Parquet, JSON, XML, XLSX, XLS.`));
      return;
    }
    cb(null, true);
  },
});

const sessionManager = new SessionStoreManager();

function getSessionStore(res: Response): WorkspaceStore {
  return res.locals.store as WorkspaceStore;
}

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  // Health & engine status (does not allocate a session)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      engine: 'SQLite WASM Analytical Engine',
      dialect: 'SQLite / ANSI SQL',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()),
      sessionOnly: true,
    });
  });

  // Explicitly destroy an ephemeral session (wipes all workspaces, datasets, rows, and SQL DBs)
  app.delete('/api/session', (req: Request, res: Response) => {
    const rawId = req.header('x-session-id') ?? (typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined);
    const cleared = sessionManager.destroySession(rawId);
    res.json({ cleared });
  });

  app.post('/api/session/clear', (req: Request, res: Response) => {
    const querySessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : undefined;
    const bodySessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : undefined;
    const rawId = req.header('x-session-id') ?? querySessionId ?? bodySessionId;
    const cleared = sessionManager.destroySession(rawId);
    res.json({ cleared });
  });

  // Attach isolated, ephemeral in-memory WorkspaceStore per browser session
  app.use('/api/projects', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const sessionId = sessionManager.normalizeSessionId(req.header('x-session-id'));
      const store = await sessionManager.getOrCreateSession(sessionId);
      res.locals.sessionId = sessionId;
      res.locals.store = store;
      next();
    } catch (err) {
      next(err);
    }
  });

  // List projects in the active session
  app.get('/api/projects', (_req: Request, res: Response) => {
    const store = getSessionStore(res);
    res.json({ projects: store.listProjects() });
  });

  // Create new ephemeral project in the active session
  app.post('/api/projects', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { name, description } = req.body as { name?: string; description?: string };
    if (!name || !name.trim()) {
      res.status(400).json({ error: 'Project name is required.' });
      return;
    }
    const project = store.createProject(name.slice(0, 80), (description ?? '').slice(0, 300));
    res.status(201).json({ project });
  });

  // Delete an ephemeral workspace in the active session
  app.delete('/api/projects/:projectId', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (project.isDemo) {
      res.status(400).json({ error: 'Use Delete Sample Data to clear datasets from the sample workspace.' });
      return;
    }
    store.deleteProject(projectId);
    res.json({ deleted: true, projects: store.listProjects() });
  });

  // Get full project state + auto-generated dashboard charts
  app.get('/api/projects/:projectId', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    await store.ensureEngineLoaded(projectId);
    const charts = await store.getDashboardCharts(projectId);
    const qualityIssues = store.getProjectQualityIssues(projectId);
    res.json({ project, charts, qualityIssues });
  });

  // Reset / reload sample workspace in the active session
  app.post('/api/projects/demo/reset', async (_req: Request, res: Response) => {
    const store = getSessionStore(res);
    const project = await store.createOrResetDemoProject();
    const charts = await store.getDashboardCharts(project.id);
    const qualityIssues = store.getProjectQualityIssues(project.id);
    res.json({ project, charts, qualityIssues });
  });

  // Multi-file upload & automated profiling + schema interpretation + relationship discovery
  app.post('/api/projects/:projectId/upload', (req: Request, res: Response) => {
    upload.array('files', 10)(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        const message = uploadErr instanceof Error ? uploadErr.message : 'File upload failed.';
        res.status(400).json({ error: message });
        return;
      }

      const store = getSessionStore(res);
      const sessionId = String(res.locals.sessionId ?? '');
      const { projectId } = req.params;
      const replaceDatasetId = typeof req.body?.replaceDatasetId === 'string' ? req.body.replaceDatasetId : undefined;
      const project = store.getProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }

      const files = req.files as Express.Multer.File[] | undefined;
      if (!files || files.length === 0) {
        res.status(400).json({ error: 'Please select at least one data file to upload.' });
        return;
      }

      const existingTableNames = new Set(
        project.datasets
          .filter((d) => d.id !== replaceDatasetId)
          .map((d) => d.tableName)
      );

      const uploadedDatasets: DatasetMeta[] = [];
      const warnings: string[] = [];

      try {
        for (const file of files) {
          const parsed = await parseDatasetBuffer(file.buffer, file.originalname);
          warnings.push(...parsed.warnings);

          const existingReplacement = replaceDatasetId
            ? project.datasets.find((d) => d.id === replaceDatasetId)
            : undefined;

          const datasetId = existingReplacement
            ? existingReplacement.id
            : `ds-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

          const tableName = existingReplacement
            ? existingReplacement.tableName
            : sanitizeTableName(file.originalname, existingTableNames);
          existingTableNames.add(tableName);

          const profiled = profileDataset(datasetId, tableName, parsed.columns, parsed.rows);
          const now = new Date().toISOString();

          const displayName = file.originalname
            .replace(/\.[^.]+$/, '')
            .replace(/[_-]+/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase());

          const meta: DatasetMeta = {
            id: datasetId,
            projectId,
            name: displayName || tableName,
            tableName,
            originalFileName: file.originalname,
            format: parsed.format,
            sizeBytes: file.size,
            rowCount: parsed.rows.length,
            columnCount: profiled.columns.length,
            missingValuesCount: profiled.missingValuesCount,
            duplicateRowsCount: profiled.duplicateRowsCount,
            duplicateColumns: profiled.duplicateColumns,
            qualityScore: profiled.qualityScore,
            status: 'ready',
            isDemo: false,
            uploadedAt: now,
            updatedAt: now,
            columns: profiled.columns,
            previewRows: parsed.rows.slice(0, 20),
          };

          store.saveDatasetRows(projectId, datasetId, parsed.rows);

          if (existingReplacement) {
            project.datasets = project.datasets.map((d) => (d.id === datasetId ? meta : d));
          } else {
            project.datasets.push(meta);
          }
          uploadedDatasets.push(meta);

          // Enrich dataset & column descriptions with Gemini asynchronously so upload returns immediately
          if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
            void interpretDatasetSchema(meta)
              .then((aiInterp) => {
                if (!sessionManager.hasSession(sessionId)) return;
                const liveProject = store.getProject(projectId);
                const liveDs = liveProject?.datasets.find((d) => d.id === datasetId);
                if (!liveProject || !liveDs) return;
                liveDs.aiDescription = aiInterp.datasetDescription;
                const byName = new Map(aiInterp.columns.map((c) => [c.name, c]));
                for (const col of liveDs.columns) {
                  const match = byName.get(col.name);
                  if (match) {
                    col.aiDescription = match.description;
                    col.dataDictionaryTerm = match.dataDictionaryTerm;
                    col.aiInferredType = match.suggestedType;
                  }
                }
                store.updateProject(liveProject);
              })
              .catch(() => {
                // Local statistical profile remains intact if background enrichment fails
              });
          }
        }

        // Reload SQL engine & recompute statistical relationships + baseline insights
        store.invalidateQualityCache(projectId);
        await store.reloadProjectEngine(projectId);
        await store.refreshStatisticalRelationships(projectId);
        const baselineInsights = await generateBaselineInsights(
          store.engine,
          projectId,
          project.datasets
        );
        store.addInsights(projectId, baselineInsights, false);
        store.updateProject(project);

        const charts = await store.getDashboardCharts(projectId);
        const qualityIssues = store.getProjectQualityIssues(projectId);

        res.status(201).json({
          uploadedDatasets,
          warnings,
          project: store.getProject(projectId),
          charts,
          qualityIssues,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to parse uploaded dataset.';
        res.status(400).json({ error: message });
      }
    });
  });

  // Delete ALL sample datasets in a project at once
  app.delete('/api/projects/:projectId/datasets/sample', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const result = await store.deleteAllSampleDatasets(projectId);
    if (!result) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const charts = await store.getDashboardCharts(projectId);
    const qualityIssues = store.getProjectQualityIssues(projectId);
    res.json({
      removedCount: result.removedCount,
      project: result.project,
      charts,
      qualityIssues,
    });
  });

  // Delete a single dataset
  app.delete('/api/projects/:projectId/datasets/:datasetId', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId, datasetId } = req.params;
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const exists = project.datasets.some((d) => d.id === datasetId);
    if (!exists) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }

    const removedDs = project.datasets.find((d) => d.id === datasetId);
    project.datasets = project.datasets.filter((d) => d.id !== datasetId);
    project.relationships = project.relationships.filter(
      (r) => r.sourceDatasetId !== datasetId && r.targetDatasetId !== datasetId
    );
    if (removedDs) {
      delete project.erdPositions[removedDs.tableName];
    }
    if (project.datasets.length === 0) {
      project.insights = [];
      project.erdPositions = {};
    }
    store.deleteDatasetRows(projectId, datasetId);
    store.invalidateQualityCache(projectId);
    await store.reloadProjectEngine(projectId);
    store.updateProject(project);

    const charts = await store.getDashboardCharts(projectId);
    const qualityIssues = store.getProjectQualityIssues(projectId);
    res.json({ project, charts, qualityIssues });
  });

  // Paginated dataset rows preview (keeps full dataset off browser memory)
  app.get('/api/projects/:projectId/datasets/:datasetId/rows', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId, datasetId } = req.params;
    const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50) || 50));

    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const dataset = project.datasets.find((d) => d.id === datasetId);
    if (!dataset) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }

    const allRows = store.loadDatasetRows(projectId, datasetId);
    res.json({
      columns: dataset.columns.map((c) => c.name),
      rows: allRows.slice(offset, offset + limit),
      totalRows: allRows.length,
      offset,
      limit,
    });
  });

  // Execute read-only SQL query
  app.post('/api/projects/:projectId/sql/execute', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const { sql } = req.body as { sql?: string };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    try {
      await store.ensureEngineLoaded(projectId);
      const result = await store.engine.executeReadOnlySql(projectId, sql ?? '');
      res.json({ result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'SQL execution error.';
      res.status(400).json({ error: message });
    }
  });

  // Natural Language to SQL via Gemini
  app.post('/api/projects/:projectId/sql/generate', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const { prompt } = req.body as { prompt?: string };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!prompt || !prompt.trim()) {
      res.status(400).json({ error: 'Please describe the query you want to generate.' });
      return;
    }

    try {
      const generated = await naturalLanguageToSql(project, prompt.trim());
      res.json({ generated, dialect: store.engine.dialect });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate SQL.';
      res.status(502).json({ error: message });
    }
  });

  // Explain SQL via Gemini
  app.post('/api/projects/:projectId/sql/explain', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const { sql } = req.body as { sql?: string };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!sql || !sql.trim()) {
      res.status(400).json({ error: 'Provide a SQL query to explain.' });
      return;
    }

    try {
      const explanation = await explainSqlQuery(project, sql.trim());
      res.json({ explanation });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to explain SQL.';
      res.status(502).json({ error: message });
    }
  });

  // Suggest SQL Fix via Gemini
  app.post('/api/projects/:projectId/sql/fix', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const { sql, errorMessage } = req.body as { sql?: string; errorMessage?: string };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!sql || !errorMessage) {
      res.status(400).json({ error: 'SQL and error message are required.' });
      return;
    }

    try {
      const fix = await suggestSqlFix(project, sql, errorMessage);
      res.json({ fix });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate SQL fix.';
      res.status(502).json({ error: message });
    }
  });

  // Save & delete Saved Queries
  app.post('/api/projects/:projectId/saved-queries', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const { name, description, sql, lastRunMs } = req.body as {
      name?: string;
      description?: string;
      sql?: string;
      lastRunMs?: number;
    };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!name?.trim() || !sql?.trim()) {
      res.status(400).json({ error: 'Query name and SQL statement are required.' });
      return;
    }

    const query: SavedQuery = {
      id: `sq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      projectId,
      name: name.trim().slice(0, 100),
      description: (description ?? '').trim().slice(0, 260),
      sql: sql.trim(),
      dialect: store.engine.dialect,
      createdAt: new Date().toISOString(),
      lastRunMs,
    };

    project.savedQueries.unshift(query);
    store.updateProject(project);
    res.status(201).json({ savedQuery: query, savedQueries: project.savedQueries });
  });

  app.delete('/api/projects/:projectId/saved-queries/:queryId', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId, queryId } = req.params;
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    project.savedQueries = project.savedQueries.filter((q) => q.id !== queryId);
    store.updateProject(project);
    res.json({ savedQueries: project.savedQueries });
  });

  // Grounded AI Data Chat (Workflow B: Plan SQL -> Execute Real SQL -> Synthesize Answer)
  app.post('/api/projects/:projectId/chat', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const { question } = req.body as { question?: string };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!question || !question.trim()) {
      res.status(400).json({ error: 'Please enter a question about your data.' });
      return;
    }
    if (project.datasets.length === 0) {
      res.status(400).json({ error: 'Upload at least one dataset before asking questions.' });
      return;
    }

    const now = new Date().toISOString();
    const userMsg: ChatMessage = {
      id: `msg-u-${Date.now().toString(36)}`,
      role: 'user',
      content: question.trim(),
      timestamp: now,
    };

    try {
      await store.ensureEngineLoaded(projectId);
      const plan = await planDataChatQuery(project, question.trim(), project.chatHistory);

      if (!plan.canAnswer) {
        const assistantMsg: ChatMessage = {
          id: `msg-a-${Date.now().toString(36)}`,
          role: 'assistant',
          content:
            plan.cannotAnswerReason ||
            'The currently uploaded datasets do not contain the fields required to answer this question accurately.',
          timestamp: new Date().toISOString(),
          canAnswer: false,
          datasetsUsed: plan.datasetsUsed,
          columnsUsed: plan.columnsUsed,
        };
        store.appendChatMessages(projectId, [userMsg, assistantMsg]);
        res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
        return;
      }

      // Execute SQL via controlled backend query engine (with 1 auto-repair pass on SQL syntax error)
      let sqlToRun = plan.sql;
      let execResult;
      try {
        execResult = await store.engine.executeReadOnlySql(projectId, sqlToRun, 200);
      } catch (sqlErr) {
        const errMsg = sqlErr instanceof Error ? sqlErr.message : String(sqlErr);
        const fix = await suggestSqlFix(project, sqlToRun, errMsg);
        sqlToRun = fix.correctedSql;
        execResult = await store.engine.executeReadOnlySql(projectId, sqlToRun, 200);
      }

      // Synthesize grounded explanation strictly from actual query results
      const synthesis = await synthesizeGroundedAnswer({
        question: question.trim(),
        sql: execResult.sql,
        columns: execResult.columns,
        rows: execResult.rows,
        rowCount: execResult.rowCount,
        datasetsUsed: plan.datasetsUsed,
      });

      const chartConfig = normalizeChatChartConfig(
        plan.recommendedChart,
        execResult.columns,
        execResult.rows
      );

      const assistantMsg: ChatMessage = {
        id: `msg-a-${Date.now().toString(36)}`,
        role: 'assistant',
        content: synthesis.answer,
        explanation: synthesis.explanation,
        timestamp: new Date().toISOString(),
        canAnswer: true,
        sql: execResult.sql,
        dialect: execResult.dialect,
        executionTimeMs: execResult.executionTimeMs,
        datasetsUsed: plan.datasetsUsed,
        columnsUsed: plan.columnsUsed,
        tableData: {
          columns: execResult.columns,
          rows: execResult.rows,
          rowCount: execResult.rowCount,
        },
        chart: chartConfig,
      };

      store.appendChatMessages(projectId, [userMsg, assistantMsg]);
      res.json({ userMessage: userMsg, assistantMessage: assistantMsg });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to process data question.';
      res.status(502).json({ error: message });
    }
  });

  app.delete('/api/projects/:projectId/chat', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    project.chatHistory = [];
    store.updateProject(project);
    res.json({ ok: true });
  });

  // Discover / AI-Enhance Relationships
  app.post('/api/projects/:projectId/relationships/discover', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const { useGemini = true } = req.body as { useGemini?: boolean };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const statistical = await store.refreshStatisticalRelationships(projectId);
    if (!useGemini || statistical.length === 0) {
      res.json({ relationships: statistical, aiEnhanced: false });
      return;
    }

    try {
      const enhanced = await enhanceRelationshipsWithGemini(project, statistical);
      const map = new Map(enhanced.map((e) => [e.id, e]));
      for (const rel of project.relationships) {
        const hit = map.get(rel.id);
        if (hit && rel.origin !== 'manual') {
          rel.aiExplanation = hit.explanation;
          rel.confidence = Math.max(0, Math.min(100, hit.adjustedConfidence));
          rel.cardinality = hit.recommendedCardinality;
          rel.origin = 'ai-assisted';
          rel.updatedAt = new Date().toISOString();
        }
      }
      store.updateProject(project);
      res.json({ relationships: project.relationships, aiEnhanced: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gemini relationship analysis failed.';
      res.status(502).json({ error: message, relationships: statistical });
    }
  });

  // Update Relationship (accept, reject, verify, edit cardinality/explanation)
  app.patch('/api/projects/:projectId/relationships/:relId', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId, relId } = req.params;
    const { status, cardinality, userExplanation, notes } = req.body as {
      status?: RelationshipStatus;
      cardinality?: RelationshipCardinality;
      userExplanation?: string;
      notes?: string;
    };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const rel = project.relationships.find((r) => r.id === relId);
    if (!rel) {
      res.status(404).json({ error: 'Relationship not found.' });
      return;
    }

    if (status && status !== rel.status) {
      const prev = rel.status;
      rel.status = status;
      store.appendCorrectionLog(projectId, {
        targetType: 'relationship',
        targetId: rel.id,
        targetLabel: `${rel.sourceTable}.${rel.sourceColumn} -> ${rel.targetTable}.${rel.targetColumn}`,
        field: 'status',
        previousValue: prev,
        newValue: status,
        source: 'user-edit',
      });
    }
    if (cardinality && cardinality !== rel.cardinality) {
      const prev = rel.cardinality;
      rel.cardinality = cardinality;
      store.appendCorrectionLog(projectId, {
        targetType: 'relationship',
        targetId: rel.id,
        targetLabel: `${rel.sourceTable}.${rel.sourceColumn} -> ${rel.targetTable}.${rel.targetColumn}`,
        field: 'cardinality',
        previousValue: prev,
        newValue: cardinality,
        source: 'user-edit',
      });
    }
    if (userExplanation !== undefined) {
      const prev = rel.userExplanation ?? rel.aiExplanation;
      rel.userExplanation = userExplanation;
      store.appendCorrectionLog(projectId, {
        targetType: 'relationship',
        targetId: rel.id,
        targetLabel: `${rel.sourceTable}.${rel.sourceColumn} -> ${rel.targetTable}.${rel.targetColumn}`,
        field: 'description',
        previousValue: prev,
        newValue: userExplanation,
        source: 'user-edit',
      });
    }
    if (notes !== undefined) {
      rel.notes = notes;
    }
    rel.updatedAt = new Date().toISOString();
    store.updateProject(project);
    res.json({ relationship: rel, relationships: project.relationships });
  });

  // Manually create Relationship (validated against actual data overlap!)
  app.post('/api/projects/:projectId/relationships', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const {
      sourceDatasetId,
      sourceColumn,
      targetDatasetId,
      targetColumn,
      cardinality,
      userExplanation,
    } = req.body as {
      sourceDatasetId?: string;
      sourceColumn?: string;
      targetDatasetId?: string;
      targetColumn?: string;
      cardinality?: RelationshipCardinality;
      userExplanation?: string;
    };

    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const srcDs = project.datasets.find((d) => d.id === sourceDatasetId);
    const tgtDs = project.datasets.find((d) => d.id === targetDatasetId);
    if (!srcDs || !tgtDs || !sourceColumn || !targetColumn) {
      res.status(400).json({ error: 'Source and target datasets and columns are required.' });
      return;
    }
    if (srcDs.id === tgtDs.id && sourceColumn === targetColumn) {
      res.status(400).json({ error: 'Cannot link a column directly to itself.' });
      return;
    }

    // Measure actual data overlap for supporting evidence
    const srcRows = store.loadDatasetRows(projectId, srcDs.id);
    const tgtRows = store.loadDatasetRows(projectId, tgtDs.id);
    const srcSet = new Set(
      srcRows.map((r) => r[sourceColumn]).filter((v) => v !== null && v !== undefined && String(v) !== '').map(String)
    );
    const tgtSet = new Set(
      tgtRows.map((r) => r[targetColumn]).filter((v) => v !== null && v !== undefined && String(v) !== '').map(String)
    );
    let matches = 0;
    const samples: string[] = [];
    for (const v of srcSet) {
      if (tgtSet.has(v)) {
        matches++;
        if (samples.length < 5) samples.push(v);
      }
    }
    const denom = Math.max(1, Math.min(srcSet.size, tgtSet.size));
    const overlapPct = Number(((matches / denom) * 100).toFixed(1));

    const now = new Date().toISOString();
    const newRel: Relationship = {
      id: `rel-manual-${Date.now().toString(36)}`,
      projectId,
      sourceDatasetId: srcDs.id,
      sourceTable: srcDs.tableName,
      sourceColumn,
      targetDatasetId: tgtDs.id,
      targetTable: tgtDs.tableName,
      targetColumn,
      cardinality: cardinality ?? 'many-to-one',
      confidence: 100,
      status: 'verified',
      origin: 'manual',
      aiExplanation: `Manually defined relationship linking ${srcDs.tableName}.${sourceColumn} to ${tgtDs.tableName}.${targetColumn}.`,
      userExplanation: userExplanation?.trim() || undefined,
      evidence: {
        nameSimilarity: sourceColumn === targetColumn ? 100 : 50,
        overlapPct,
        matchingValuesCount: matches,
        sourceDistinctCount: srcSet.size,
        targetDistinctCount: tgtSet.size,
        sampleMatches: samples,
        typeMatch: true,
      },
      createdAt: now,
      updatedAt: now,
    };

    project.relationships.unshift(newRel);
    store.updateProject(project);
    res.status(201).json({ relationship: newRel, relationships: project.relationships });
  });

  // Delete Relationship
  app.delete('/api/projects/:projectId/relationships/:relId', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId, relId } = req.params;
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    project.relationships = project.relationships.filter((r) => r.id !== relId);
    store.updateProject(project);
    res.json({ relationships: project.relationships });
  });

  // Save ERD node positions
  app.put('/api/projects/:projectId/erd/positions', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const { positions } = req.body as { positions?: Record<string, { x: number; y: number }> };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (positions && typeof positions === 'object') {
      project.erdPositions = positions;
      store.updateProject(project);
    }
    res.json({ erdPositions: project.erdPositions });
  });

  // Generate AI Insights grounded in real SQL aggregates
  app.post('/api/projects/:projectId/insights/generate', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (project.datasets.length === 0) {
      res.status(400).json({ error: 'Upload datasets before generating insights.' });
      return;
    }

    try {
      await store.ensureEngineLoaded(projectId);
      const charts = await store.getDashboardCharts(projectId);
      const aggregateSummaries = [
        ...charts.map((c) => ({
          metric: c.title,
          table: c.datasetTable,
          dataPoints: c.data.slice(0, 15),
        })),
        ...project.datasets.map((d) => ({
          table: d.tableName,
          rowCount: d.rowCount,
          qualityScore: d.qualityScore,
          missingValues: d.missingValuesCount,
          duplicateRows: d.duplicateRowsCount,
          numericSummaries: d.columns
            .filter((c) => c.mean !== undefined)
            .map((c) => ({
              column: c.name,
              min: c.min,
              max: c.max,
              mean: c.mean,
              median: c.median,
              outliers: c.outlierCount,
            })),
        })),
      ];

      const geminiInsights = await generateGeminiInsights(project, aggregateSummaries);
      store.addInsights(projectId, geminiInsights, true);
      res.json({ insights: store.getProject(projectId)?.insights ?? [] });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate AI insights.';
      res.status(502).json({ error: message });
    }
  });

  // Edit an insight in Review & Refine
  app.patch('/api/projects/:projectId/insights/:insightId', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId, insightId } = req.params;
    const { userEditedSummary, notes } = req.body as { userEditedSummary?: string; notes?: string };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const insight = project.insights.find((i) => i.id === insightId);
    if (!insight) {
      res.status(404).json({ error: 'Insight not found.' });
      return;
    }
    if (userEditedSummary !== undefined) {
      store.appendCorrectionLog(projectId, {
        targetType: 'insight',
        targetId: insight.id,
        targetLabel: insight.title,
        field: 'summary',
        previousValue: insight.userEditedSummary || insight.summary,
        newValue: userEditedSummary,
        source: 'user-edit',
      });
      insight.userEditedSummary = userEditedSummary;
    }
    if (notes !== undefined) {
      insight.notes = notes;
    }
    store.updateProject(project);
    res.json({ insight, insights: project.insights });
  });

  // AI Data Quality Recommendations
  app.post('/api/projects/:projectId/quality/recommendations', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const issues = store.getProjectQualityIssues(projectId);
    try {
      const recommendations = await generateQualityRecommendations(project, issues);
      res.json({ recommendations });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate quality recommendations.';
      res.status(502).json({ error: message });
    }
  });

  // Update Dataset or Column Metadata (Review & Refine Studio)
  app.patch('/api/projects/:projectId/metadata/dataset/:datasetId', (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId, datasetId } = req.params;
    const { userDescription, notes } = req.body as { userDescription?: string; notes?: string };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const ds = project.datasets.find((d) => d.id === datasetId);
    if (!ds) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }
    if (userDescription !== undefined) {
      store.appendCorrectionLog(projectId, {
        targetType: 'dataset',
        targetId: ds.id,
        targetLabel: ds.tableName,
        field: 'description',
        previousValue: ds.userDescription ?? ds.aiDescription ?? '',
        newValue: userDescription,
        source: 'user-edit',
      });
      ds.userDescription = userDescription;
    }
    if (notes !== undefined) {
      ds.notes = notes;
    }
    ds.updatedAt = new Date().toISOString();
    store.updateProject(project);
    res.json({ project });
  });

  app.patch(
    '/api/projects/:projectId/metadata/dataset/:datasetId/column/:columnName',
    async (req: Request, res: Response) => {
      const store = getSessionStore(res);
      const { projectId, datasetId, columnName } = req.params;
      const { userDescription, userCorrectedType, dataDictionaryTerm, notes } = req.body as {
        userDescription?: string;
        userCorrectedType?: InferredColumnType;
        dataDictionaryTerm?: string;
        notes?: string;
      };

      const project = store.getProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }
      const ds = project.datasets.find((d) => d.id === datasetId);
      if (!ds) {
        res.status(404).json({ error: 'Dataset not found.' });
        return;
      }
      const col = ds.columns.find((c) => c.name === columnName);
      if (!col) {
        res.status(404).json({ error: 'Column not found.' });
        return;
      }

      let typeChanged = false;
      if (userDescription !== undefined) {
        store.appendCorrectionLog(projectId, {
          targetType: 'column',
          targetId: `${ds.id}.${col.name}`,
          targetLabel: `${ds.tableName}.${col.name}`,
          field: 'description',
          previousValue: col.userDescription ?? col.aiDescription ?? '',
          newValue: userDescription,
          source: 'user-edit',
        });
        col.userDescription = userDescription;
      }
      if (userCorrectedType && userCorrectedType !== col.userCorrectedType) {
        store.appendCorrectionLog(projectId, {
          targetType: 'column',
          targetId: `${ds.id}.${col.name}`,
          targetLabel: `${ds.tableName}.${col.name}`,
          field: 'dataType',
          previousValue: col.userCorrectedType ?? col.aiInferredType ?? col.originalType,
          newValue: userCorrectedType,
          source: 'user-edit',
        });
        col.userCorrectedType = userCorrectedType;
        typeChanged = true;
      }
      if (dataDictionaryTerm !== undefined) {
        col.dataDictionaryTerm = dataDictionaryTerm;
      }
      if (notes !== undefined) {
        col.notes = notes;
      }

      ds.updatedAt = new Date().toISOString();
      store.updateProject(project);
      if (typeChanged) {
        await store.reloadProjectEngine(projectId);
      }

      res.json({ project });
    }
  );

  // "Teach Gemini" natural-language metadata correction endpoint
  app.post('/api/projects/:projectId/metadata/teach', async (req: Request, res: Response) => {
    const store = getSessionStore(res);
    const { projectId } = req.params;
    const { instruction } = req.body as { instruction?: string };
    const project = store.getProject(projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    if (!instruction || !instruction.trim()) {
      res.status(400).json({ error: 'Please describe the correction you want Gemini to learn.' });
      return;
    }

    try {
      const parsed = await interpretUserCorrection(project, instruction.trim());
      let appliedCount = 0;

      for (const du of parsed.datasetUpdates) {
        const ds = project.datasets.find((d) => d.tableName === du.tableName);
        if (!ds) continue;
        if (du.userDescription) {
          store.appendCorrectionLog(projectId, {
            targetType: 'dataset',
            targetId: ds.id,
            targetLabel: ds.tableName,
            field: 'description',
            previousValue: ds.userDescription ?? ds.aiDescription ?? '',
            newValue: du.userDescription,
            source: 'gemini-instruction',
            instruction: instruction.trim(),
          });
          ds.userDescription = du.userDescription;
          appliedCount++;
        }
        if (du.notes) ds.notes = du.notes;
      }

      let typeChanged = false;
      for (const cu of parsed.columnUpdates) {
        const ds = project.datasets.find((d) => d.tableName === cu.tableName);
        const col = ds?.columns.find((c) => c.name === cu.columnName);
        if (!ds || !col) continue;
        if (cu.userDescription) {
          store.appendCorrectionLog(projectId, {
            targetType: 'column',
            targetId: `${ds.id}.${col.name}`,
            targetLabel: `${ds.tableName}.${col.name}`,
            field: 'description',
            previousValue: col.userDescription ?? col.aiDescription ?? '',
            newValue: cu.userDescription,
            source: 'gemini-instruction',
            instruction: instruction.trim(),
          });
          col.userDescription = cu.userDescription;
          appliedCount++;
        }
        if (cu.userCorrectedType) {
          store.appendCorrectionLog(projectId, {
            targetType: 'column',
            targetId: `${ds.id}.${col.name}`,
            targetLabel: `${ds.tableName}.${col.name}`,
            field: 'dataType',
            previousValue: col.userCorrectedType ?? col.aiInferredType ?? col.originalType,
            newValue: cu.userCorrectedType,
            source: 'gemini-instruction',
            instruction: instruction.trim(),
          });
          col.userCorrectedType = cu.userCorrectedType;
          typeChanged = true;
          appliedCount++;
        }
        if (cu.dataDictionaryTerm) col.dataDictionaryTerm = cu.dataDictionaryTerm;
        if (cu.notes) col.notes = cu.notes;
      }

      for (const ru of parsed.relationshipUpdates) {
        const rel = project.relationships.find(
          (r) =>
            (r.sourceTable === ru.sourceTable &&
              r.sourceColumn === ru.sourceColumn &&
              r.targetTable === ru.targetTable &&
              r.targetColumn === ru.targetColumn) ||
            (r.sourceTable === ru.targetTable &&
              r.sourceColumn === ru.targetColumn &&
              r.targetTable === ru.sourceTable &&
              r.targetColumn === ru.sourceColumn)
        );
        if (!rel) continue;
        if (ru.action === 'verify') rel.status = 'verified';
        if (ru.action === 'reject') rel.status = 'rejected';
        if (ru.userExplanation) rel.userExplanation = ru.userExplanation;
        store.appendCorrectionLog(projectId, {
          targetType: 'relationship',
          targetId: rel.id,
          targetLabel: `${rel.sourceTable}.${rel.sourceColumn} -> ${rel.targetTable}.${rel.targetColumn}`,
          field: ru.action,
          previousValue: rel.aiExplanation,
          newValue: ru.userExplanation || ru.action,
          source: 'gemini-instruction',
          instruction: instruction.trim(),
        });
        appliedCount++;
      }

      store.updateProject(project);
      if (typeChanged) {
        await store.reloadProjectEngine(projectId);
      }

      res.json({
        summary: parsed.summary,
        appliedCount,
        project: store.getProject(projectId),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to interpret correction instruction.';
      res.status(502).json({ error: message });
    }
  });

  // Mount Vite middleware in dev or serve static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DataMind AI server listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start DataMind AI server:', err);
  process.exit(1);
});
