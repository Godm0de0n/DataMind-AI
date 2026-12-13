export type SupportedFileFormat = 'csv' | 'json' | 'xml' | 'xlsx' | 'xls' | 'parquet';

export type InferredColumnType =
  | 'integer'
  | 'float'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'email'
  | 'id'
  | 'string';

export type NavigationView =
  | 'overview'
  | 'datasets'
  | 'chat'
  | 'sql'
  | 'relationships'
  | 'erd'
  | 'insights'
  | 'quality'
  | 'review'
  | 'settings';

export interface ColumnProfile {
  name: string;
  originalType: InferredColumnType;
  aiInferredType?: InferredColumnType;
  userCorrectedType?: InferredColumnType;
  nullable: boolean;
  missingCount: number;
  missingPct: number;
  uniqueCount: number;
  cardinalityRatio: number;
  isPrimaryKeyCandidate: boolean;
  isForeignKeyCandidate: boolean;
  isHighCardinality: boolean;
  outlierCount: number;
  invalidFormatCount: number;
  suspiciousValueCount: number;
  min?: number | string;
  max?: number | string;
  mean?: number;
  median?: number;
  stdDev?: number;
  sampleValues: (string | number | boolean | null)[];
  topValues: { value: string; count: number }[];
  aiDescription?: string;
  userDescription?: string;
  dataDictionaryTerm?: string;
  notes?: string;
  qualityScore: number;
}

export interface DatasetMeta {
  id: string;
  projectId: string;
  name: string;
  tableName: string;
  originalFileName: string;
  format: SupportedFileFormat;
  sizeBytes: number;
  rowCount: number;
  columnCount: number;
  missingValuesCount: number;
  duplicateRowsCount: number;
  duplicateColumns: string[][];
  qualityScore: number;
  status: 'processing' | 'ready' | 'error';
  errorMessage?: string;
  isDemo: boolean;
  uploadedAt: string;
  updatedAt: string;
  aiDescription?: string;
  userDescription?: string;
  notes?: string;
  columns: ColumnProfile[];
  previewRows: Record<string, unknown>[];
}

export type RelationshipCardinality = 'one-to-one' | 'one-to-many' | 'many-to-one' | 'many-to-many';
export type RelationshipStatus = 'suggested' | 'accepted' | 'verified' | 'rejected';

export interface Relationship {
  id: string;
  projectId: string;
  sourceDatasetId: string;
  sourceTable: string;
  sourceColumn: string;
  targetDatasetId: string;
  targetTable: string;
  targetColumn: string;
  cardinality: RelationshipCardinality;
  confidence: number; // 0 to 100
  status: RelationshipStatus;
  origin: 'statistical' | 'ai-assisted' | 'manual';
  aiExplanation: string;
  userExplanation?: string;
  evidence: {
    nameSimilarity: number;
    overlapPct: number;
    matchingValuesCount: number;
    sourceDistinctCount: number;
    targetDistinctCount: number;
    sampleMatches: string[];
    typeMatch: boolean;
  };
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export type InsightCategory =
  | 'pattern'
  | 'trend'
  | 'outlier'
  | 'correlation'
  | 'business'
  | 'anomaly'
  | 'quality';

export interface InsightItem {
  id: string;
  projectId: string;
  title: string;
  category: InsightCategory;
  severity: 'info' | 'positive' | 'warning' | 'critical';
  summary: string;
  userEditedSummary?: string;
  derivation: string;
  datasetsUsed: string[];
  columnsUsed: string[];
  metricLabel?: string;
  metricValue?: string;
  origin: 'statistical' | 'gemini';
  notes?: string;
  createdAt: string;
}

export interface DataQualityIssue {
  id: string;
  datasetId: string;
  tableName: string;
  columnName?: string;
  issueType:
    | 'missing_values'
    | 'duplicate_rows'
    | 'duplicate_columns'
    | 'invalid_format'
    | 'inconsistent_type'
    | 'outliers'
    | 'suspicious_values'
    | 'high_cardinality';
  severity: 'low' | 'medium' | 'high';
  affectedCount: number;
  affectedPct: number;
  description: string;
  recommendation: string;
  sampleRows: Record<string, unknown>[];
}

export interface DashboardChartSpec {
  id: string;
  title: string;
  subtitle: string;
  chartType: 'bar' | 'line' | 'area' | 'pie' | 'scatter';
  xKey: string;
  yKey: string;
  yLabel: string;
  datasetTable: string;
  sql: string;
  data: Record<string, unknown>[];
  rationale: string;
}

export interface SqlExecutionResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  totalRowsBeforeLimit?: number;
  truncated: boolean;
  executionTimeMs: number;
  dialect: string;
  sql: string;
}

export interface SavedQuery {
  id: string;
  projectId: string;
  name: string;
  description: string;
  sql: string;
  dialect: string;
  createdAt: string;
  lastRunMs?: number;
}

export interface ChatChartConfig {
  chartType: 'bar' | 'line' | 'area' | 'pie' | 'scatter';
  title: string;
  xKey: string;
  yKey: string;
  yLabel?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  sql?: string;
  dialect?: string;
  executionTimeMs?: number;
  datasetsUsed?: string[];
  columnsUsed?: string[];
  explanation?: string;
  canAnswer?: boolean;
  tableData?: {
    columns: string[];
    rows: Record<string, unknown>[];
    rowCount: number;
  };
  chart?: ChatChartConfig;
  error?: string;
}

export interface MetadataCorrectionLog {
  id: string;
  projectId: string;
  targetType: 'dataset' | 'column' | 'relationship' | 'insight';
  targetId: string;
  targetLabel: string;
  field: string;
  previousValue: string;
  newValue: string;
  source: 'user-edit' | 'gemini-instruction';
  instruction?: string;
  timestamp: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  datasetCount: number;
  totalRecords: number;
}

export interface ProjectState {
  id: string;
  name: string;
  description: string;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  datasets: DatasetMeta[];
  relationships: Relationship[];
  insights: InsightItem[];
  savedQueries: SavedQuery[];
  chatHistory: ChatMessage[];
  correctionLogs: MetadataCorrectionLog[];
  erdPositions: Record<string, { x: number; y: number }>;
  engineInfo: {
    name: string;
    dialect: string;
    readOnlyEnforced: boolean;
    supportedConnectors: string[];
  };
}
