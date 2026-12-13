/**
 * Read-only SQL validation & safety guard.
 * Enforces strictly read-only analytical queries (SELECT / WITH / EXPLAIN),
 * blocks stacked multi-statement injection, and blocks DDL/DML/PRAGMA commands.
 */

export interface SqlValidationResult {
  valid: boolean;
  sanitizedSql?: string;
  error?: string;
}

const FORBIDDEN_KEYWORDS = [
  'INSERT',
  'UPDATE',
  'DELETE',
  'DROP',
  'ALTER',
  'CREATE',
  'TRUNCATE',
  'REPLACE',
  'ATTACH',
  'DETACH',
  'PRAGMA',
  'VACUUM',
  'REINDEX',
  'GRANT',
  'REVOKE',
  'COMMIT',
  'ROLLBACK',
  'SAVEPOINT',
  'BEGIN',
  'MERGE',
  'EXEC',
  'EXECUTE',
  'CALL',
  'LOAD_EXTENSION',
];

/**
 * Strips SQL comments and string literals so keyword & semicolon checks
 * cannot be bypassed or triggered by harmless values inside quotes.
 */
function stripCommentsAndStrings(sql: string): string {
  let result = '';
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Line comment -- ...
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < len && sql[i] !== '\n') i++;
      result += ' ';
      continue;
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      result += ' ';
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      i++;
      while (i < len) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
        } else if (sql[i] === "'") {
          i++;
          break;
        } else {
          i++;
        }
      }
      result += " '' ";
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      i++;
      while (i < len) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          i += 2;
        } else if (sql[i] === '"') {
          i++;
          break;
        } else {
          i++;
        }
      }
      result += ' "id" ';
      continue;
    }

    result += ch;
    i++;
  }

  return result;
}

export function validateReadOnlySql(rawSql: string): SqlValidationResult {
  if (!rawSql || typeof rawSql !== 'string') {
    return { valid: false, error: 'SQL query cannot be empty.' };
  }

  const trimmed = rawSql.trim();
  if (!trimmed) {
    return { valid: false, error: 'SQL query cannot be empty.' };
  }

  if (trimmed.length > 20000) {
    return { valid: false, error: 'SQL query exceeds maximum allowed length (20,000 characters).' };
  }

  // Strip trailing single semicolon for cleanliness
  const withoutTrailingSemi = trimmed.replace(/;\s*$/, '').trim();
  const stripped = stripCommentsAndStrings(withoutTrailingSemi).trim();

  if (!stripped) {
    return { valid: false, error: 'SQL query contains no executable statement.' };
  }

  // Reject multi-statement queries (any remaining semicolon outside string literals)
  if (stripped.includes(';')) {
    return {
      valid: false,
      error: 'Multi-statement SQL queries are blocked for security. Run one SELECT or WITH statement at a time.',
    };
  }

  const upperStripped = stripped.toUpperCase();

  // Must start with SELECT, WITH, or EXPLAIN QUERY PLAN / EXPLAIN
  const startsWithAllowed = /^(SELECT|WITH|EXPLAIN)\b/.test(upperStripped);
  if (!startsWithAllowed) {
    return {
      valid: false,
      error: 'Only read-only SELECT, WITH, or EXPLAIN queries are permitted in this analytical workspace.',
    };
  }

  // Check for forbidden DDL/DML keywords as standalone tokens
  for (const kw of FORBIDDEN_KEYWORDS) {
    const regex = new RegExp(`\\b${kw}\\b`, 'i');
    if (regex.test(upperStripped)) {
      return {
        valid: false,
        error: `Statement blocked: "${kw}" operations are not permitted in read-only mode.`,
      };
    }
  }

  return {
    valid: true,
    sanitizedSql: withoutTrailingSemi,
  };
}

/**
 * Safely quotes a SQL identifier (table or column name) for SQLite/ANSI SQL.
 */
export function quoteIdentifier(name: string): string {
  const safe = name.replace(/"/g, '""');
  return `"${safe}"`;
}

/**
 * Normalizes a filename or table label into a clean SQL-safe snake_case identifier.
 */
export function sanitizeTableName(rawName: string, existingNames: Set<string> = new Set()): string {
  const withoutExt = rawName.replace(/\.[^.]+$/, '');
  let base = withoutExt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!base || /^[0-9]/.test(base)) {
    base = `dataset_${base || 'table'}`;
  }
  base = base.slice(0, 48);

  let candidate = base;
  let suffix = 2;
  while (existingNames.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix++;
  }
  return candidate;
}

export function sanitizeColumnName(rawName: string, existing: Set<string>): string {
  let base = String(rawName ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!base) base = 'column';
  if (/^[0-9]/.test(base)) base = `col_${base}`;
  base = base.slice(0, 60);

  let candidate = base;
  let suffix = 2;
  while (existing.has(candidate)) {
    candidate = `${base}_${suffix}`;
    suffix++;
  }
  existing.add(candidate);
  return candidate;
}
