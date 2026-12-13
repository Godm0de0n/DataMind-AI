import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';
import type {
  ChatChartConfig,
  ChatMessage,
  DataQualityIssue,
  DatasetMeta,
  InferredColumnType,
  InsightCategory,
  InsightItem,
  ProjectState,
  Relationship,
} from '../../src/types/analytics.ts';

const MODEL_FAST = 'gemini-4-hydrogen';
const MODEL_REASONING = 'gemini-4-hydrogen';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      'Gemini API key is not configured. Please add GEMINI_API_KEY in Settings > Secrets to enable AI workflows.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatGeminiError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg)) {
    return new Error(
      'Gemini API authentication failed. Please verify your API key in Settings > Secrets.'
    );
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(msg)) {
    return new Error(
      'Gemini API rate limit or quota reached. Please retry shortly or check your API quota in Settings > Secrets.'
    );
  }
  return new Error(msg || 'Gemini AI request failed.');
}

async function generateStructuredJson<T>(options: {
  prompt: string;
  systemInstruction: string;
  responseSchema: Schema;
  thinkingLevel?: ThinkingLevel;
  model?: string;
}): Promise<T> {
  const ai = getClient();
  const model = options.model ?? MODEL_FAST;
  let lastError: unknown;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: options.prompt,
        config: {
          systemInstruction: options.systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: options.responseSchema,
          thinkingConfig: {
            thinkingLevel: options.thinkingLevel ?? ThinkingLevel.LOW,
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('Gemini returned an empty structured response.');
      }
      return JSON.parse(rawText) as T;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /503|500|429|timeout|ECONNRESET|ETIMEDOUT/i.test(msg);
      if (!isTransient || attempt === 2) {
        throw formatGeminiError(err);
      }
      await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
    }
  }

  throw formatGeminiError(lastError);
}

/**
 * Builds a compact, token-efficient metadata context for Gemini.
 * Never sends full datasets; includes user-corrected descriptions, types,
 * verified relationships, and summary statistics so Gemini stays grounded.
 */
export function buildProjectSchemaContext(project: ProjectState): string {
  const tableBlocks = project.datasets.map((ds) => {
    const desc = ds.userDescription || ds.aiDescription || 'No description';
    const notes = ds.notes ? ` | User Notes: ${ds.notes}` : '';
    const cols = ds.columns
      .map((c) => {
        const effType = c.userCorrectedType ?? c.aiInferredType ?? c.originalType;
        const cDesc = c.userDescription || c.aiDescription || '';
        const pk = c.isPrimaryKeyCandidate ? ' [PK]' : '';
        const fk = c.isForeignKeyCandidate ? ' [FK-candidate]' : '';
        const stats =
          c.min !== undefined && c.max !== undefined
            ? ` range=[${c.min}..${c.max}]`
            : '';
        const samples = c.sampleValues.slice(0, 4).map((v) => JSON.stringify(v)).join(', ');
        const noteTag = c.notes ? ` note="${c.notes}"` : '';
        return `  - ${c.name} (${effType}${pk}${fk}, nulls=${c.missingCount}, unique=${c.uniqueCount}${stats}, samples=[${samples}])${cDesc ? `: ${cDesc}` : ''}${noteTag}`;
      })
      .join('\n');

    return `TABLE "${ds.tableName}" (${ds.rowCount} rows, quality=${ds.qualityScore}/100): ${desc}${notes}\n${cols}`;
  });

  const activeRels = project.relationships
    .filter((r) => r.status !== 'rejected')
    .map(
      (r) =>
        `- ${r.sourceTable}.${r.sourceColumn} -> ${r.targetTable}.${r.targetColumn} (${r.cardinality}, status=${r.status}, overlap=${r.evidence.overlapPct}%): ${r.userExplanation || r.aiExplanation}`
    )
    .join('\n');

  const recentCorrections = project.correctionLogs
    .slice(0, 10)
    .map((c) => `- [${c.targetLabel}.${c.field}]: updated to "${c.newValue}"`)
    .join('\n');

  return [
    `SQL Dialect: ${project.engineInfo.dialect}`,
    `Tables:\n${tableBlocks.join('\n\n')}`,
    activeRels ? `Known Relationships:\n${activeRels}` : 'Known Relationships: None yet',
    recentCorrections ? `Recent User Corrections (HIGHEST PRIORITY):\n${recentCorrections}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

// 1. Dataset Schema & Column Interpretation
export async function interpretDatasetSchema(dataset: DatasetMeta): Promise<{
  datasetDescription: string;
  columns: {
    name: string;
    description: string;
    dataDictionaryTerm: string;
    suggestedType: InferredColumnType;
  }[];
}> {
  const compactProfile = {
    tableName: dataset.tableName,
    originalFileName: dataset.originalFileName,
    rowCount: dataset.rowCount,
    columns: dataset.columns.map((c) => ({
      name: c.name,
      inferredType: c.originalType,
      missingPct: c.missingPct,
      uniqueCount: c.uniqueCount,
      min: c.min,
      max: c.max,
      samples: c.sampleValues.slice(0, 5),
    })),
  };

  return generateStructuredJson({
    model: MODEL_FAST,
    thinkingLevel: ThinkingLevel.LOW,
    systemInstruction:
      'You are a senior data architect. Given a dataset profile, generate concise, accurate business descriptions, clean data dictionary terms, and verify inferred data types. Never invent facts not supported by column names or sample values.',
    prompt: `Interpret this dataset schema and produce a clean metadata summary:\n${JSON.stringify(compactProfile, null, 2)}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        datasetDescription: { type: Type.STRING },
        columns: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING },
              description: { type: Type.STRING },
              dataDictionaryTerm: { type: Type.STRING },
              suggestedType: {
                type: Type.STRING,
                enum: ['integer', 'float', 'boolean', 'date', 'datetime', 'email', 'id', 'string'],
              },
            },
            required: ['name', 'description', 'dataDictionaryTerm', 'suggestedType'],
          },
        },
      },
      required: ['datasetDescription', 'columns'],
    },
  });
}

// 2. Natural-Language to SQL Generation
export async function naturalLanguageToSql(
  project: ProjectState,
  question: string
): Promise<{
  sql: string;
  explanation: string;
  datasetsUsed: string[];
  columnsUsed: string[];
  canAnswer: boolean;
  cannotAnswerReason?: string;
}> {
  const schemaContext = buildProjectSchemaContext(project);

  return generateStructuredJson({
    model: MODEL_REASONING,
    thinkingLevel: ThinkingLevel.MEDIUM,
    systemInstruction: `You are an expert analytics SQL engineer writing read-only ${project.engineInfo.dialect} queries.
RULES:
1. Only use table names and column names that exist in the provided schema.
2. Only write a single read-only SELECT or WITH statement. Never write INSERT, UPDATE, DELETE, DROP, ALTER, or PRAGMA.
3. Use SQLite-compatible functions (e.g., substr(date_col, 1, 7) for YYYY-MM grouping, ROUND(val, 2), COALESCE, CASE WHEN).
4. Respect all user corrections and verified relationships.
5. If the question cannot be answered from the available tables/columns, set canAnswer=false and explain clearly why.`,
    prompt: `Schema Context:\n${schemaContext}\n\nUser Request: "${question}"`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        canAnswer: { type: Type.BOOLEAN },
        cannotAnswerReason: { type: Type.STRING },
        sql: { type: Type.STRING },
        explanation: { type: Type.STRING },
        datasetsUsed: { type: Type.ARRAY, items: { type: Type.STRING } },
        columnsUsed: { type: Type.ARRAY, items: { type: Type.STRING } },
      },
      required: ['canAnswer', 'sql', 'explanation', 'datasetsUsed', 'columnsUsed'],
    },
  });
}

// 3. Explain SQL
export async function explainSqlQuery(
  project: ProjectState,
  sql: string
): Promise<{
  summary: string;
  steps: string[];
  performanceNotes: string;
}> {
  const schemaContext = buildProjectSchemaContext(project);

  return generateStructuredJson({
    model: MODEL_FAST,
    thinkingLevel: ThinkingLevel.LOW,
    systemInstruction:
      'You are a SQL instructor and query analyst. Explain the provided SQL query clearly in plain English, clause by clause, grounded in the project schema.',
    prompt: `Schema:\n${schemaContext}\n\nSQL Query:\n${sql}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        summary: { type: Type.STRING },
        steps: { type: Type.ARRAY, items: { type: Type.STRING } },
        performanceNotes: { type: Type.STRING },
      },
      required: ['summary', 'steps', 'performanceNotes'],
    },
  });
}

// 4. Diagnose and Fix SQL Errors
export async function suggestSqlFix(
  project: ProjectState,
  brokenSql: string,
  errorMessage: string
): Promise<{
  diagnosis: string;
  correctedSql: string;
  changesMade: string;
}> {
  const schemaContext = buildProjectSchemaContext(project);

  return generateStructuredJson({
    model: MODEL_REASONING,
    thinkingLevel: ThinkingLevel.LOW,
    systemInstruction: `You are a SQL debugger for ${project.engineInfo.dialect}. Fix the broken read-only SELECT/WITH query using only exact table and column names from the schema.`,
    prompt: `Schema:\n${schemaContext}\n\nBroken SQL:\n${brokenSql}\n\nEngine Error:\n${errorMessage}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        diagnosis: { type: Type.STRING },
        correctedSql: { type: Type.STRING },
        changesMade: { type: Type.STRING },
      },
      required: ['diagnosis', 'correctedSql', 'changesMade'],
    },
  });
}

// 5. Conversational Data Chat Planning (Step 1 of Grounded Chat)
export async function planDataChatQuery(
  project: ProjectState,
  question: string,
  history: ChatMessage[]
): Promise<{
  canAnswer: boolean;
  cannotAnswerReason?: string;
  sql: string;
  datasetsUsed: string[];
  columnsUsed: string[];
  recommendedChart?: {
    shouldRender: boolean;
    chartType: 'bar' | 'line' | 'area' | 'pie' | 'scatter';
    title: string;
    xKey: string;
    yKey: string;
    yLabel: string;
  };
}> {
  const schemaContext = buildProjectSchemaContext(project);
  const recentHistory = history
    .slice(-6)
    .map((m) => `${m.role.toUpperCase()}: ${m.content}${m.sql ? ` [SQL used: ${m.sql}]` : ''}`)
    .join('\n');

  return generateStructuredJson({
    model: MODEL_REASONING,
    thinkingLevel: ThinkingLevel.MEDIUM,
    systemInstruction: `You are DataMind AI, a grounded analytical planner for ${project.engineInfo.dialect}.
Your job is to convert the user's question (considering conversation history) into an exact read-only SQL query and optional chart specification.
CRITICAL RULES:
- Never guess or fabricate data. Always write a SQL query to fetch the real numbers.
- Use exact table and column names from the schema.
- When recommending a chart, xKey and yKey MUST exactly match the SQL SELECT alias names.
- If the uploaded datasets do not contain the columns needed to answer the question, set canAnswer=false and explain clearly what is missing.`,
    prompt: `Schema:\n${schemaContext}\n\nConversation History:\n${recentHistory || '(New conversation)'}\n\nCurrent User Question: "${question}"`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        canAnswer: { type: Type.BOOLEAN },
        cannotAnswerReason: { type: Type.STRING },
        sql: { type: Type.STRING },
        datasetsUsed: { type: Type.ARRAY, items: { type: Type.STRING } },
        columnsUsed: { type: Type.ARRAY, items: { type: Type.STRING } },
        recommendedChart: {
          type: Type.OBJECT,
          properties: {
            shouldRender: { type: Type.BOOLEAN },
            chartType: { type: Type.STRING, enum: ['bar', 'line', 'area', 'pie', 'scatter'] },
            title: { type: Type.STRING },
            xKey: { type: Type.STRING },
            yKey: { type: Type.STRING },
            yLabel: { type: Type.STRING },
          },
          required: ['shouldRender', 'chartType', 'title', 'xKey', 'yKey', 'yLabel'],
        },
      },
      required: ['canAnswer', 'sql', 'datasetsUsed', 'columnsUsed'],
    },
  });
}

// 6. Grounded Answer Synthesis (Step 2 of Chat — explains ACTUAL SQL results only)
export async function synthesizeGroundedAnswer(options: {
  question: string;
  sql: string;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  datasetsUsed: string[];
}): Promise<{
  answer: string;
  explanation: string;
}> {
  const sampleRows = options.rows.slice(0, 30);

  return generateStructuredJson({
    model: MODEL_FAST,
    thinkingLevel: ThinkingLevel.LOW,
    systemInstruction:
      'You are DataMind AI, a precise business intelligence analyst. Answer the user question strictly using the provided SQL query results. Cite exact figures from the result set. Never invent numbers or extrapolate beyond the returned rows. Keep the answer crisp, clear, and executive-ready.',
    prompt: `User Question: "${options.question}"
SQL Executed: ${options.sql}
Datasets Used: ${options.datasetsUsed.join(', ')}
Total Rows Returned: ${options.rowCount}
Result Columns: ${JSON.stringify(options.columns)}
Returned Data (first ${sampleRows.length} rows):
${JSON.stringify(sampleRows, null, 2)}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        answer: { type: Type.STRING },
        explanation: { type: Type.STRING },
      },
      required: ['answer', 'explanation'],
    },
  });
}

// 7. Semantic Relationship Enhancement (reviews statistically validated candidates)
export async function enhanceRelationshipsWithGemini(
  project: ProjectState,
  candidates: Relationship[]
): Promise<
  {
    id: string;
    explanation: string;
    adjustedConfidence: number;
    recommendedCardinality: 'one-to-one' | 'one-to-many' | 'many-to-one' | 'many-to-many';
  }[]
> {
  if (candidates.length === 0) return [];
  const schemaContext = buildProjectSchemaContext(project);
  const compactCandidates = candidates.map((c) => ({
    id: c.id,
    source: `${c.sourceTable}.${c.sourceColumn}`,
    target: `${c.targetTable}.${c.targetColumn}`,
    detectedCardinality: c.cardinality,
    statisticalConfidence: c.confidence,
    overlapPct: c.evidence.overlapPct,
    matchingValuesCount: c.evidence.matchingValuesCount,
    sampleMatches: c.evidence.sampleMatches,
  }));

  const result = await generateStructuredJson<{
    relationships: {
      id: string;
      explanation: string;
      adjustedConfidence: number;
      recommendedCardinality: 'one-to-one' | 'one-to-many' | 'many-to-one' | 'many-to-many';
    }[];
  }>({
    model: MODEL_REASONING,
    thinkingLevel: ThinkingLevel.LOW,
    systemInstruction:
      'You are a database architect validating candidate foreign-key relationships discovered through statistical value overlap. Provide clear business explanations grounded in the overlap evidence and schema metadata, and refine confidence (0-100) only when semantics strongly support or contradict the statistical link.',
    prompt: `Schema:\n${schemaContext}\n\nStatistically Discovered Candidates:\n${JSON.stringify(compactCandidates, null, 2)}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        relationships: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              explanation: { type: Type.STRING },
              adjustedConfidence: { type: Type.INTEGER },
              recommendedCardinality: {
                type: Type.STRING,
                enum: ['one-to-one', 'one-to-many', 'many-to-one', 'many-to-many'],
              },
            },
            required: ['id', 'explanation', 'adjustedConfidence', 'recommendedCardinality'],
          },
        },
      },
      required: ['relationships'],
    },
  });

  return result.relationships;
}

// 8. Grounded Insights Generation from Local Profiles & Aggregates
export async function generateGeminiInsights(
  project: ProjectState,
  aggregateSummaries: Record<string, unknown>[]
): Promise<InsightItem[]> {
  const schemaContext = buildProjectSchemaContext(project);

  const res = await generateStructuredJson<{
    insights: {
      title: string;
      category: InsightCategory;
      severity: 'info' | 'positive' | 'warning' | 'critical';
      summary: string;
      derivation: string;
      datasetsUsed: string[];
      columnsUsed: string[];
      metricLabel: string;
      metricValue: string;
    }[];
  }>({
    model: MODEL_REASONING,
    thinkingLevel: ThinkingLevel.MEDIUM,
    systemInstruction:
      'You are a lead data analyst generating executive insights strictly grounded in the provided dataset profiles and SQL aggregates. Every insight must cite real numbers from the aggregates and explain how it was derived. Return 4 to 6 high-signal, non-redundant insights.',
    prompt: `Schema Context:\n${schemaContext}\n\nComputed SQL Aggregates & Profile Metrics:\n${JSON.stringify(aggregateSummaries, null, 2)}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        insights: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              category: {
                type: Type.STRING,
                enum: ['pattern', 'trend', 'outlier', 'correlation', 'business', 'anomaly', 'quality'],
              },
              severity: { type: Type.STRING, enum: ['info', 'positive', 'warning', 'critical'] },
              summary: { type: Type.STRING },
              derivation: { type: Type.STRING },
              datasetsUsed: { type: Type.ARRAY, items: { type: Type.STRING } },
              columnsUsed: { type: Type.ARRAY, items: { type: Type.STRING } },
              metricLabel: { type: Type.STRING },
              metricValue: { type: Type.STRING },
            },
            required: [
              'title',
              'category',
              'severity',
              'summary',
              'derivation',
              'datasetsUsed',
              'columnsUsed',
              'metricLabel',
              'metricValue',
            ],
          },
        },
      },
      required: ['insights'],
    },
  });

  const now = new Date().toISOString();
  return res.insights.map((item, idx) => ({
    ...item,
    id: `ins-gemini-${Date.now().toString(36)}-${idx}`,
    projectId: project.id,
    origin: 'gemini' as const,
    createdAt: now,
  }));
}

// 9. Data Quality Recommendations
export async function generateQualityRecommendations(
  project: ProjectState,
  issues: DataQualityIssue[]
): Promise<{
  executiveSummary: string;
  prioritizedActions: {
    title: string;
    tableName: string;
    impact: 'high' | 'medium' | 'low';
    action: string;
    sqlPreview: string;
  }[];
}> {
  const compactIssues = issues.slice(0, 20).map((i) => ({
    table: i.tableName,
    column: i.columnName,
    type: i.issueType,
    severity: i.severity,
    affectedCount: i.affectedCount,
    affectedPct: i.affectedPct,
    description: i.description,
  }));

  return generateStructuredJson({
    model: MODEL_FAST,
    thinkingLevel: ThinkingLevel.LOW,
    systemInstruction:
      'You are a data quality engineer. Analyze the profiled data quality issues and return a concise executive summary plus prioritized, non-destructive SQL diagnostic checks (SELECT only) and remediation guidance.',
    prompt: `Project: ${project.name}\nDetected Issues:\n${JSON.stringify(compactIssues, null, 2)}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        executiveSummary: { type: Type.STRING },
        prioritizedActions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              tableName: { type: Type.STRING },
              impact: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
              action: { type: Type.STRING },
              sqlPreview: { type: Type.STRING },
            },
            required: ['title', 'tableName', 'impact', 'action', 'sqlPreview'],
          },
        },
      },
      required: ['executiveSummary', 'prioritizedActions'],
    },
  });
}

// 10. Natural-Language User Correction Interpreter (Review & Refine Studio)
export async function interpretUserCorrection(
  project: ProjectState,
  instruction: string
): Promise<{
  understood: boolean;
  summary: string;
  datasetUpdates: { tableName: string; userDescription?: string; notes?: string }[];
  columnUpdates: {
    tableName: string;
    columnName: string;
    userDescription?: string;
    userCorrectedType?: InferredColumnType;
    dataDictionaryTerm?: string;
    notes?: string;
  }[];
  relationshipUpdates: {
    sourceTable: string;
    sourceColumn: string;
    targetTable: string;
    targetColumn: string;
    action: 'verify' | 'reject' | 'update_description';
    userExplanation?: string;
  }[];
}> {
  const schemaContext = buildProjectSchemaContext(project);

  return generateStructuredJson({
    model: MODEL_REASONING,
    thinkingLevel: ThinkingLevel.MEDIUM,
    systemInstruction:
      'You are a metadata governance assistant for DataMind AI. A user is correcting AI-generated metadata (for example: "This column actually represents the invoice number, not the customer ID"). Translate their natural-language instruction into exact structured metadata updates referencing ONLY existing tableName and columnName values from the schema.',
    prompt: `Current Project Schema & Relationships:\n${schemaContext}\n\nUser Correction Instruction: "${instruction}"`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        understood: { type: Type.BOOLEAN },
        summary: { type: Type.STRING },
        datasetUpdates: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              tableName: { type: Type.STRING },
              userDescription: { type: Type.STRING },
              notes: { type: Type.STRING },
            },
            required: ['tableName'],
          },
        },
        columnUpdates: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              tableName: { type: Type.STRING },
              columnName: { type: Type.STRING },
              userDescription: { type: Type.STRING },
              userCorrectedType: {
                type: Type.STRING,
                enum: ['integer', 'float', 'boolean', 'date', 'datetime', 'email', 'id', 'string'],
              },
              dataDictionaryTerm: { type: Type.STRING },
              notes: { type: Type.STRING },
            },
            required: ['tableName', 'columnName'],
          },
        },
        relationshipUpdates: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              sourceTable: { type: Type.STRING },
              sourceColumn: { type: Type.STRING },
              targetTable: { type: Type.STRING },
              targetColumn: { type: Type.STRING },
              action: { type: Type.STRING, enum: ['verify', 'reject', 'update_description'] },
              userExplanation: { type: Type.STRING },
            },
            required: ['sourceTable', 'sourceColumn', 'targetTable', 'targetColumn', 'action'],
          },
        },
      },
      required: ['understood', 'summary', 'datasetUpdates', 'columnUpdates', 'relationshipUpdates'],
    },
  });
}

export function normalizeChatChartConfig(
  recommended:
    | {
        shouldRender: boolean;
        chartType: 'bar' | 'line' | 'area' | 'pie' | 'scatter';
        title: string;
        xKey: string;
        yKey: string;
        yLabel: string;
      }
    | undefined,
  columns: string[],
  rows: Record<string, unknown>[]
): ChatChartConfig | undefined {
  if (!recommended || !recommended.shouldRender || rows.length < 2) return undefined;
  const xKey = columns.includes(recommended.xKey) ? recommended.xKey : columns[0];
  const yKey = columns.includes(recommended.yKey)
    ? recommended.yKey
    : columns.find((c) => c !== xKey && typeof rows[0]?.[c] === 'number');
  if (!xKey || !yKey) return undefined;
  return {
    chartType: recommended.chartType,
    title: recommended.title,
    xKey,
    yKey,
    yLabel: recommended.yLabel || yKey,
  };
}
