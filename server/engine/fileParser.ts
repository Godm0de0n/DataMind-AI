import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { XMLParser } from 'fast-xml-parser';
import { parquetReadObjects } from 'hyparquet';
import type { SupportedFileFormat } from '../../src/types/analytics.ts';
import { sanitizeColumnName } from './sqlGuard.ts';

export interface ParsedDatasetResult {
  format: SupportedFileFormat;
  columns: string[];
  rows: Record<string, unknown>[];
  warnings: string[];
}

const MAX_ROWS_ALLOWED = 50000;

export function detectFileFormat(fileName: string): SupportedFileFormat | null {
  const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'csv':
    case 'tsv':
      return 'csv';
    case 'json':
    case 'ndjson':
    case 'jsonl':
      return 'json';
    case 'xml':
      return 'xml';
    case 'xlsx':
      return 'xlsx';
    case 'xls':
      return 'xls';
    case 'parquet':
      return 'parquet';
    default:
      return null;
  }
}

function normalizeRows(rawRows: unknown[]): { columns: string[]; rows: Record<string, unknown>[]; warnings: string[] } {
  const warnings: string[] = [];
  if (!Array.isArray(rawRows) || rawRows.length === 0) {
    throw new Error('The uploaded file contains no tabular records.');
  }

  let sliced = rawRows;
  if (rawRows.length > MAX_ROWS_ALLOWED) {
    sliced = rawRows.slice(0, MAX_ROWS_ALLOWED);
    warnings.push(`Dataset truncated to the first ${MAX_ROWS_ALLOWED.toLocaleString()} rows to maintain interactive performance.`);
  }

  // Collect all unique raw keys across sample & full rows
  const rawKeyOrder: string[] = [];
  const seenRawKeys = new Set<string>();
  for (const item of sliced) {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      for (const key of Object.keys(item as Record<string, unknown>)) {
        if (!seenRawKeys.has(key)) {
          seenRawKeys.add(key);
          rawKeyOrder.push(key);
        }
      }
    }
  }

  if (rawKeyOrder.length === 0) {
    throw new Error('Could not detect any columns in the uploaded file.');
  }

  const usedCleanCols = new Set<string>();
  const keyMap = new Map<string, string>();
  const columns: string[] = [];
  for (const rawKey of rawKeyOrder) {
    const clean = sanitizeColumnName(rawKey, usedCleanCols);
    keyMap.set(rawKey, clean);
    columns.push(clean);
  }

  const normalizedRows: Record<string, unknown>[] = [];
  for (const item of sliced) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const row: Record<string, unknown> = {};
    let hasAnyValue = false;

    for (const rawKey of rawKeyOrder) {
      const cleanKey = keyMap.get(rawKey)!;
      const val = obj[rawKey];

      if (val === undefined || val === null || val === '') {
        row[cleanKey] = null;
      } else if (typeof val === 'bigint') {
        row[cleanKey] = Number(val);
        hasAnyValue = true;
      } else if (val instanceof Date) {
        row[cleanKey] = val.toISOString().split('T')[0];
        hasAnyValue = true;
      } else if (typeof val === 'object') {
        row[cleanKey] = JSON.stringify(val);
        hasAnyValue = true;
      } else if (typeof val === 'string') {
        const trimmed = val.trim();
        row[cleanKey] = trimmed === '' ? null : trimmed;
        if (trimmed !== '') hasAnyValue = true;
      } else {
        row[cleanKey] = val;
        hasAnyValue = true;
      }
    }

    if (hasAnyValue) {
      normalizedRows.push(row);
    }
  }

  if (normalizedRows.length === 0) {
    throw new Error('No non-empty records were found after parsing.');
  }

  return { columns, rows: normalizedRows, warnings };
}

function findArrayInObject(obj: unknown, depth = 0): unknown[] | null {
  if (depth > 5 || !obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj)) {
    if (obj.length > 0 && typeof obj[0] === 'object' && obj[0] !== null) {
      return obj;
    }
    return null;
  }

  let best: unknown[] | null = null;
  for (const val of Object.values(obj as Record<string, unknown>)) {
    if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'object' && val[0] !== null) {
      if (!best || val.length > best.length) {
        best = val;
      }
    } else if (val && typeof val === 'object') {
      const nested = findArrayInObject(val, depth + 1);
      if (nested && (!best || nested.length > best.length)) {
        best = nested;
      }
    }
  }
  return best;
}

export async function parseDatasetBuffer(
  buffer: Buffer,
  fileName: string
): Promise<ParsedDatasetResult> {
  const format = detectFileFormat(fileName);
  if (!format) {
    throw new Error(
      `Unsupported file format for "${fileName}". Supported formats: CSV, Parquet, JSON, XML, XLSX, XLS.`
    );
  }

  if (format === 'csv') {
    const text = buffer.toString('utf-8');
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: 'greedy',
      dynamicTyping: true,
    });
    if (parsed.errors.length > 0 && (!parsed.data || parsed.data.length === 0)) {
      throw new Error(`CSV parse error: ${parsed.errors[0].message}`);
    }
    const { columns, rows, warnings } = normalizeRows(parsed.data);
    return { format, columns, rows, warnings };
  }

  if (format === 'json') {
    const text = buffer.toString('utf-8').trim();
    let parsedData: unknown;
    try {
      parsedData = JSON.parse(text);
    } catch {
      // Attempt NDJSON / JSON Lines parsing
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) {
        throw new Error('JSON file is empty.');
      }
      parsedData = lines.map((line, idx) => {
        try {
          return JSON.parse(line);
        } catch {
          throw new Error(`Invalid JSON syntax on line ${idx + 1}.`);
        }
      });
    }

    let records: unknown[] | null = null;
    if (Array.isArray(parsedData)) {
      records = parsedData;
    } else if (parsedData && typeof parsedData === 'object') {
      records = findArrayInObject(parsedData) ?? [parsedData];
    }

    if (!records || records.length === 0) {
      throw new Error('JSON file does not contain an array of objects or valid records.');
    }
    const { columns, rows, warnings } = normalizeRows(records);
    return { format, columns, rows, warnings };
  }

  if (format === 'xml') {
    const text = buffer.toString('utf-8');
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      parseTagValue: true,
      trimValues: true,
    });
    const xmlObj = parser.parse(text);
    const records = findArrayInObject(xmlObj);
    if (!records || records.length === 0) {
      // Fallback: if single root with child object
      const rootVals = Object.values(xmlObj as Record<string, unknown>);
      const firstObj = rootVals.find((v) => v && typeof v === 'object');
      if (firstObj) {
        const { columns, rows, warnings } = normalizeRows([firstObj]);
        return { format, columns, rows, warnings };
      }
      throw new Error('Could not find repeating record elements in the XML document.');
    }
    const { columns, rows, warnings } = normalizeRows(records);
    return { format, columns, rows, warnings };
  }

  if (format === 'xlsx' || format === 'xls') {
    const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: true });
    const firstSheetName = workbook.SheetNames.find((name) => {
      const sheet = workbook.Sheets[name];
      const json = XLSX.utils.sheet_to_json(sheet, { defval: null });
      return json.length > 0;
    });

    if (!firstSheetName) {
      throw new Error('Excel workbook does not contain any populated worksheets.');
    }
    const sheet = workbook.Sheets[firstSheetName];
    const sheetRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: null });
    const { columns, rows, warnings } = normalizeRows(sheetRows);
    if (workbook.SheetNames.length > 1) {
      warnings.push(`Imported primary worksheet "${firstSheetName}" (${workbook.SheetNames.length} sheets found).`);
    }
    return { format, columns, rows, warnings };
  }

  if (format === 'parquet') {
    const copy = new Uint8Array(buffer.byteLength);
    copy.set(buffer);
    const parquetRows = await parquetReadObjects({ file: copy.buffer });
    const { columns, rows, warnings } = normalizeRows(parquetRows as unknown[]);
    return { format, columns, rows, warnings };
  }

  throw new Error(`Unsupported format: ${format}`);
}
