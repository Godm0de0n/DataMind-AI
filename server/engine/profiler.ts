import type {
  ColumnProfile,
  DataQualityIssue,
  DatasetMeta,
  InferredColumnType,
} from '../../src/types/analytics.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_REGEX = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
const NON_NEGATIVE_HINTS = /(price|amount|cost|revenue|total|qty|quantity|stock|fee|count|age|salary)/i;
const ID_NAME_HINTS = /(^id$|_id$|_key$|_code$|_num$|_ref$|uuid|sku)/i;

function isMissing(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === 'string') {
    const t = val.trim().toLowerCase();
    return t === '' || t === 'null' || t === 'n/a' || t === 'na' || t === 'nan' || t === 'undefined';
  }
  if (typeof val === 'number' && Number.isNaN(val)) return true;
  return false;
}

function parseNumeric(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/^[$,£€]/, '').replace(/,/g, '');
    if (cleaned === '') return null;
    const n = Number(cleaned);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function inferColumnType(colName: string, nonNullValues: unknown[]): InferredColumnType {
  if (nonNullValues.length === 0) return 'string';

  const sample = nonNullValues.slice(0, 500);
  let intCount = 0;
  let floatCount = 0;
  let boolCount = 0;
  let dateCount = 0;
  let datetimeCount = 0;
  let emailCount = 0;

  for (const val of sample) {
    if (typeof val === 'boolean') {
      boolCount++;
      continue;
    }
    const str = String(val).trim();
    const lower = str.toLowerCase();
    if (lower === 'true' || lower === 'false') {
      boolCount++;
      continue;
    }
    if (EMAIL_REGEX.test(str)) {
      emailCount++;
      continue;
    }
    if (ISO_DATETIME_REGEX.test(str) && !Number.isNaN(Date.parse(str))) {
      datetimeCount++;
      continue;
    }
    if (ISO_DATE_REGEX.test(str) && !Number.isNaN(Date.parse(str))) {
      dateCount++;
      continue;
    }
    const num = parseNumeric(val);
    if (num !== null) {
      if (Number.isInteger(num) && !str.includes('.')) {
        intCount++;
      } else {
        floatCount++;
      }
    }
  }

  const total = sample.length;
  if (emailCount / total >= 0.7 || (/email/i.test(colName) && emailCount / total >= 0.4)) return 'email';
  if (boolCount / total >= 0.9) return 'boolean';
  if (datetimeCount / total >= 0.8) return 'datetime';
  if ((dateCount + datetimeCount) / total >= 0.8) return 'date';
  if ((intCount + floatCount) / total >= 0.85) {
    if (ID_NAME_HINTS.test(colName) && floatCount === 0) return 'id';
    return floatCount > 0 ? 'float' : 'integer';
  }
  if (ID_NAME_HINTS.test(colName)) return 'id';
  return 'string';
}

export interface ProfiledDatasetOutput {
  columns: ColumnProfile[];
  missingValuesCount: number;
  duplicateRowsCount: number;
  duplicateColumns: string[][];
  qualityScore: number;
  issues: DataQualityIssue[];
}

export function profileDataset(
  datasetId: string,
  tableName: string,
  columnNames: string[],
  rows: Record<string, unknown>[]
): ProfiledDatasetOutput {
  const rowCount = rows.length;
  let totalMissing = 0;
  const issues: DataQualityIssue[] = [];

  // 1. Detect duplicate rows
  const rowSignatureCounts = new Map<string, number>();
  const duplicateRowSamples: Record<string, unknown>[] = [];
  let duplicateRowsCount = 0;

  for (const row of rows) {
    const sig = JSON.stringify(columnNames.map((c) => row[c] ?? null));
    const prev = rowSignatureCounts.get(sig) ?? 0;
    rowSignatureCounts.set(sig, prev + 1);
    if (prev >= 1) {
      duplicateRowsCount++;
      if (duplicateRowSamples.length < 10) {
        duplicateRowSamples.push(row);
      }
    }
  }

  if (duplicateRowsCount > 0) {
    const pct = Number(((duplicateRowsCount / Math.max(rowCount, 1)) * 100).toFixed(2));
    issues.push({
      id: `${datasetId}-dup-rows`,
      datasetId,
      tableName,
      issueType: 'duplicate_rows',
      severity: pct > 5 ? 'high' : 'medium',
      affectedCount: duplicateRowsCount,
      affectedPct: pct,
      description: `${duplicateRowsCount} exact duplicate record${duplicateRowsCount === 1 ? '' : 's'} detected (${pct}% of rows).`,
      recommendation: 'Deduplicate records using primary key or composite business keys before running aggregate revenue/volume queries.',
      sampleRows: duplicateRowSamples,
    });
  }

  // 2. Detect duplicate columns (identical values across all rows)
  const colFingerprints = new Map<string, string[]>();
  const sampleLimit = Math.min(rowCount, 500);
  for (const col of columnNames) {
    const fp = rows
      .slice(0, sampleLimit)
      .map((r) => String(r[col] ?? ''))
      .join('\x1f');
    const group = colFingerprints.get(fp) ?? [];
    group.push(col);
    colFingerprints.set(fp, group);
  }
  const duplicateColumns: string[][] = [];
  for (const group of colFingerprints.values()) {
    if (group.length > 1) {
      duplicateColumns.push(group);
      issues.push({
        id: `${datasetId}-dup-col-${group.join('_')}`,
        datasetId,
        tableName,
        columnName: group.join(', '),
        issueType: 'duplicate_columns',
        severity: 'low',
        affectedCount: group.length,
        affectedPct: Number(((group.length / Math.max(columnNames.length, 1)) * 100).toFixed(1)),
        description: `Columns ${group.join(' and ')} contain identical values across sampled rows.`,
        recommendation: 'Verify whether one column is redundant and document the canonical column in Review & Refine.',
        sampleRows: rows.slice(0, 5),
      });
    }
  }

  // 3. Profile each column
  const columns: ColumnProfile[] = columnNames.map((colName) => {
    const nonNullValues: unknown[] = [];
    const missingRows: Record<string, unknown>[] = [];
    let missingCount = 0;

    for (const row of rows) {
      const val = row[colName];
      if (isMissing(val)) {
        missingCount++;
        if (missingRows.length < 8) missingRows.push(row);
      } else {
        nonNullValues.push(val);
      }
    }

    totalMissing += missingCount;
    const missingPct = rowCount > 0 ? Number(((missingCount / rowCount) * 100).toFixed(2)) : 0;
    const inferredType = inferColumnType(colName, nonNullValues);

    // Distinct counts & top values
    const freqMap = new Map<string, number>();
    for (const v of nonNullValues) {
      const key = String(v);
      freqMap.set(key, (freqMap.get(key) ?? 0) + 1);
    }
    const uniqueCount = freqMap.size;
    const cardinalityRatio = nonNullValues.length > 0 ? Number((uniqueCount / nonNullValues.length).toFixed(4)) : 0;

    const topValues = Array.from(freqMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([value, count]) => ({ value, count }));

    const sampleValues = Array.from(freqMap.keys()).slice(0, 5);

    const tableStem = tableName.toLowerCase().replace(/s$/, '');
    const isSelfId =
      colName.toLowerCase() === 'id' ||
      colName.toLowerCase() === `${tableStem}_id` ||
      colName.toLowerCase() === `${tableStem}id`;
    const hasExplicitSelfId = columnNames.some((c) => {
      const lc = c.toLowerCase();
      return lc === 'id' || lc === `${tableStem}_id` || lc === `${tableStem}id`;
    });

    const isPrimaryKeyCandidate =
      rowCount >= 2 &&
      missingCount === 0 &&
      (uniqueCount === rowCount || (isSelfId && uniqueCount / rowCount >= 0.97)) &&
      (isSelfId || (!hasExplicitSelfId && (ID_NAME_HINTS.test(colName) || inferredType === 'id' || inferredType === 'integer')));

    const isForeignKeyCandidate =
      !isPrimaryKeyCandidate &&
      ID_NAME_HINTS.test(colName) &&
      uniqueCount > 1;

    const isHighCardinality =
      inferredType === 'string' &&
      !ID_NAME_HINTS.test(colName) &&
      rowCount >= 20 &&
      cardinalityRatio > 0.85;

    // Numeric statistics, outliers (IQR), and suspicious values
    let min: number | string | undefined;
    let max: number | string | undefined;
    let mean: number | undefined;
    let median: number | undefined;
    let stdDev: number | undefined;
    let outlierCount = 0;
    let suspiciousValueCount = 0;
    let invalidFormatCount = 0;
    const outlierRows: Record<string, unknown>[] = [];
    const suspiciousRows: Record<string, unknown>[] = [];
    const invalidFormatRows: Record<string, unknown>[] = [];

    if (inferredType === 'integer' || inferredType === 'float') {
      const nums: number[] = [];
      for (const row of rows) {
        const val = row[colName];
        if (isMissing(val)) continue;
        const n = parseNumeric(val);
        if (n === null) {
          invalidFormatCount++;
          if (invalidFormatRows.length < 8) invalidFormatRows.push(row);
        } else {
          nums.push(n);
          if (NON_NEGATIVE_HINTS.test(colName) && n < 0) {
            suspiciousValueCount++;
            if (suspiciousRows.length < 8) suspiciousRows.push(row);
          }
        }
      }

      if (nums.length > 0) {
        const sorted = [...nums].sort((a, b) => a - b);
        min = sorted[0];
        max = sorted[sorted.length - 1];
        const sum = sorted.reduce((acc, v) => acc + v, 0);
        mean = Number((sum / sorted.length).toFixed(2));
        const mid = Math.floor(sorted.length / 2);
        median =
          sorted.length % 2 === 0
            ? Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2))
            : sorted[mid];

        const variance =
          sorted.reduce((acc, v) => acc + Math.pow(v - mean!, 2), 0) / sorted.length;
        stdDev = Number(Math.sqrt(variance).toFixed(2));

        // IQR outlier detection (only when enough records exist)
        if (sorted.length >= 10) {
          const q1 = sorted[Math.floor(sorted.length * 0.25)];
          const q3 = sorted[Math.floor(sorted.length * 0.75)];
          const iqr = q3 - q1;
          if (iqr > 0) {
            const lowerBound = q1 - 2.5 * iqr;
            const upperBound = q3 + 2.5 * iqr;
            for (const row of rows) {
              const n = parseNumeric(row[colName]);
              if (n !== null && (n < lowerBound || n > upperBound)) {
                outlierCount++;
                if (outlierRows.length < 8) outlierRows.push(row);
              }
            }
          }
        }
      }
    } else if (inferredType === 'email') {
      for (const row of rows) {
        const val = row[colName];
        if (isMissing(val)) continue;
        if (!EMAIL_REGEX.test(String(val).trim())) {
          invalidFormatCount++;
          if (invalidFormatRows.length < 8) invalidFormatRows.push(row);
        }
      }
    } else if (inferredType === 'date' || inferredType === 'datetime') {
      const validDates: string[] = [];
      for (const row of rows) {
        const val = row[colName];
        if (isMissing(val)) continue;
        const s = String(val).trim();
        if (Number.isNaN(Date.parse(s))) {
          invalidFormatCount++;
          if (invalidFormatRows.length < 8) invalidFormatRows.push(row);
        } else {
          validDates.push(s);
        }
      }
      if (validDates.length > 0) {
        validDates.sort();
        min = validDates[0];
        max = validDates[validDates.length - 1];
      }
    }

    // Emit column-level quality issues
    if (missingCount > 0) {
      issues.push({
        id: `${datasetId}-missing-${colName}`,
        datasetId,
        tableName,
        columnName: colName,
        issueType: 'missing_values',
        severity: missingPct > 15 ? 'high' : missingPct > 3 ? 'medium' : 'low',
        affectedCount: missingCount,
        affectedPct: missingPct,
        description: `Column "${colName}" has ${missingCount} missing value${missingCount === 1 ? '' : 's'} (${missingPct}%).`,
        recommendation: 'Review null records to determine if values should be imputed, defaulted, or filtered in downstream reports.',
        sampleRows: missingRows,
      });
    }

    if (invalidFormatCount > 0) {
      const pct = Number(((invalidFormatCount / Math.max(rowCount, 1)) * 100).toFixed(2));
      issues.push({
        id: `${datasetId}-invalid-${colName}`,
        datasetId,
        tableName,
        columnName: colName,
        issueType: inferredType === 'integer' || inferredType === 'float' ? 'inconsistent_type' : 'invalid_format',
        severity: pct > 5 ? 'high' : 'medium',
        affectedCount: invalidFormatCount,
        affectedPct: pct,
        description: `${invalidFormatCount} value${invalidFormatCount === 1 ? '' : 's'} in "${colName}" ${invalidFormatCount === 1 ? 'violates' : 'violate'} expected ${inferredType} formatting.`,
        recommendation: `Standardize malformed ${inferredType} entries or inspect raw ingestion source for schema drift.`,
        sampleRows: invalidFormatRows,
      });
    }

    if (suspiciousValueCount > 0) {
      const pct = Number(((suspiciousValueCount / Math.max(rowCount, 1)) * 100).toFixed(2));
      issues.push({
        id: `${datasetId}-suspicious-${colName}`,
        datasetId,
        tableName,
        columnName: colName,
        issueType: 'suspicious_values',
        severity: 'high',
        affectedCount: suspiciousValueCount,
        affectedPct: pct,
        description: `${suspiciousValueCount} negative value${suspiciousValueCount === 1 ? '' : 's'} found in "${colName}" where non-negative quantities or monetary amounts are expected.`,
        recommendation: 'Verify whether negative entries represent refunds/adjustments or upstream data entry errors.',
        sampleRows: suspiciousRows,
      });
    }

    if (outlierCount > 0) {
      const pct = Number(((outlierCount / Math.max(rowCount, 1)) * 100).toFixed(2));
      issues.push({
        id: `${datasetId}-outlier-${colName}`,
        datasetId,
        tableName,
        columnName: colName,
        issueType: 'outliers',
        severity: pct > 5 ? 'medium' : 'low',
        affectedCount: outlierCount,
        affectedPct: pct,
        description: `${outlierCount} statistical outlier${outlierCount === 1 ? '' : 's'} detected in "${colName}" (>2.5× IQR from quartiles).`,
        recommendation: 'Inspect extreme values to distinguish legitimate enterprise/bulk transactions from erroneous spikes.',
        sampleRows: outlierRows,
      });
    }

    if (isHighCardinality) {
      issues.push({
        id: `${datasetId}-card-${colName}`,
        datasetId,
        tableName,
        columnName: colName,
        issueType: 'high_cardinality',
        severity: 'low',
        affectedCount: uniqueCount,
        affectedPct: Number((cardinalityRatio * 100).toFixed(1)),
        description: `Text column "${colName}" has very high cardinality (${uniqueCount} unique values across ${rowCount} rows).`,
        recommendation: 'Avoid using high-cardinality free-text fields directly as categorical chart dimensions.',
        sampleRows: rows.slice(0, 5),
      });
    }

    // Compute deterministic column quality score (0-100)
    const missingPenalty = Math.min(45, missingPct * 1.4);
    const formatPenalty = Math.min(35, (invalidFormatCount / Math.max(rowCount, 1)) * 200);
    const suspiciousPenalty = Math.min(25, (suspiciousValueCount / Math.max(rowCount, 1)) * 180);
    const outlierPenalty = Math.min(10, (outlierCount / Math.max(rowCount, 1)) * 40);
    const colQualityScore = Math.max(
      0,
      Math.round(100 - missingPenalty - formatPenalty - suspiciousPenalty - outlierPenalty)
    );

    return {
      name: colName,
      originalType: inferredType,
      nullable: missingCount > 0,
      missingCount,
      missingPct,
      uniqueCount,
      cardinalityRatio,
      isPrimaryKeyCandidate,
      isForeignKeyCandidate,
      isHighCardinality,
      outlierCount,
      invalidFormatCount,
      suspiciousValueCount,
      min,
      max,
      mean,
      median,
      stdDev,
      sampleValues,
      topValues,
      qualityScore: colQualityScore,
    };
  });

  // Dataset quality score: average of column scores minus duplicate row penalty
  const avgColScore =
    columns.length > 0
      ? columns.reduce((sum, c) => sum + c.qualityScore, 0) / columns.length
      : 100;
  const dupPenalty = Math.min(20, (duplicateRowsCount / Math.max(rowCount, 1)) * 120);
  const qualityScore = Math.max(0, Math.round(avgColScore - dupPenalty));

  return {
    columns,
    missingValuesCount: totalMissing,
    duplicateRowsCount,
    duplicateColumns,
    qualityScore,
    issues,
  };
}

export function buildProjectQualitySummary(datasets: DatasetMeta[]): {
  overallScore: number;
  totalMissing: number;
  totalDuplicates: number;
  totalColumns: number;
  totalRecords: number;
} {
  if (datasets.length === 0) {
    return { overallScore: 100, totalMissing: 0, totalDuplicates: 0, totalColumns: 0, totalRecords: 0 };
  }
  const totalRecords = datasets.reduce((s, d) => s + d.rowCount, 0);
  const totalColumns = datasets.reduce((s, d) => s + d.columnCount, 0);
  const totalMissing = datasets.reduce((s, d) => s + d.missingValuesCount, 0);
  const totalDuplicates = datasets.reduce((s, d) => s + d.duplicateRowsCount, 0);
  const overallScore = Math.round(
    datasets.reduce((s, d) => s + d.qualityScore, 0) / datasets.length
  );
  return { overallScore, totalMissing, totalDuplicates, totalColumns, totalRecords };
}
