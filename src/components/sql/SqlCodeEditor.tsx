import { useRef, type KeyboardEvent } from 'react';

interface SqlCodeEditorProps {
  value: string;
  onChange: (next: string) => void;
  onExecute: () => void;
  placeholder?: string;
}

const SQL_KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'FULL', 'CROSS',
  'ON', 'AS', 'GROUP', 'BY', 'ORDER', 'ASC', 'DESC', 'LIMIT', 'OFFSET', 'HAVING', 'WITH',
  'DISTINCT', 'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
  'UNION', 'ALL', 'LIKE', 'BETWEEN', 'EXISTS', 'CAST', 'OVER', 'PARTITION', 'ROWS', 'EXPLAIN',
]);

const SQL_FUNCTIONS = new Set([
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'ROUND', 'COALESCE', 'SUBSTR', 'LENGTH', 'LOWER',
  'UPPER', 'TRIM', 'STRFTIME', 'DATE', 'IFNULL', 'NULLIF', 'ROW_NUMBER', 'RANK', 'DENSE_RANK',
]);

function renderHighlightedSql(code: string) {
  const tokenRegex = /(--[^\n]*|'[^']*'|"[^"]*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
  const parts: { text: string; type: 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'func' }[] = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(code)) !== null) {
    if (match.index > lastIdx) {
      parts.push({ text: code.slice(lastIdx, match.index), type: 'plain' });
    }
    const token = match[0];
    if (token.startsWith('--')) {
      parts.push({ text: token, type: 'comment' });
    } else if (token.startsWith("'") || token.startsWith('"')) {
      parts.push({ text: token, type: 'string' });
    } else if (/^\d/.test(token)) {
      parts.push({ text: token, type: 'number' });
    } else if (SQL_KEYWORDS.has(token.toUpperCase())) {
      parts.push({ text: token, type: 'keyword' });
    } else if (SQL_FUNCTIONS.has(token.toUpperCase())) {
      parts.push({ text: token, type: 'func' });
    } else {
      parts.push({ text: token, type: 'plain' });
    }
    lastIdx = tokenRegex.lastIndex;
  }

  if (lastIdx < code.length) {
    parts.push({ text: code.slice(lastIdx), type: 'plain' });
  }

  return parts.map((p, i) => {
    switch (p.type) {
      case 'keyword':
        return (
          <span key={i} className="text-indigo-600 dark:text-indigo-400 font-semibold">
            {p.text}
          </span>
        );
      case 'func':
        return (
          <span key={i} className="text-sky-600 dark:text-sky-400">
            {p.text}
          </span>
        );
      case 'string':
        return (
          <span key={i} className="text-emerald-700 dark:text-emerald-400">
            {p.text}
          </span>
        );
      case 'number':
        return (
          <span key={i} className="text-amber-700 dark:text-amber-300">
            {p.text}
          </span>
        );
      case 'comment':
        return (
          <span key={i} className="text-slate-400 dark:text-slate-500 italic">
            {p.text}
          </span>
        );
      default:
        return <span key={i}>{p.text}</span>;
    }
  });
}

export function SqlCodeEditor({ value, onChange, onExecute, placeholder }: SqlCodeEditorProps) {
  const preRef = useRef<HTMLPreElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const lines = Math.max(8, value.split('\n').length);

  const handleScroll = () => {
    if (preRef.current && textareaRef.current) {
      preRef.current.scrollTop = textareaRef.current.scrollTop;
      preRef.current.scrollLeft = textareaRef.current.scrollLeft;
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      onExecute();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const updated = value.slice(0, start) + '  ' + value.slice(end);
      onChange(updated);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      });
    }
  };

  return (
    <div className="relative flex rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0D1117] overflow-hidden font-mono text-[13px] leading-6">
      {/* Line numbers */}
      <div
        aria-hidden="true"
        className="select-none py-3.5 px-3 text-right text-slate-400 dark:text-slate-600 bg-slate-100/80 dark:bg-slate-900/60 border-r border-slate-200 dark:border-slate-800 tabular-nums shrink-0"
      >
        {Array.from({ length: lines }, (_, idx) => (
          <div key={idx}>{idx + 1}</div>
        ))}
      </div>

      {/* Highlighted overlay + transparent editable textarea */}
      <div className="relative flex-1 min-h-[220px] overflow-hidden">
        <pre
          ref={preRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 m-0 p-3.5 overflow-hidden whitespace-pre-wrap break-words text-slate-900 dark:text-slate-100"
        >
          {value ? renderHighlightedSql(value) : (
            <span className="text-slate-400 dark:text-slate-500">{placeholder}</span>
          )}
          {'\n'}
        </pre>

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onScroll={handleScroll}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          aria-label="SQL Query Editor"
          placeholder={placeholder}
          className="relative z-10 w-full h-full min-h-[220px] p-3.5 bg-transparent text-transparent caret-indigo-600 dark:caret-indigo-400 resize-y focus:outline-none whitespace-pre-wrap break-words placeholder:text-transparent"
        />
      </div>
    </div>
  );
}
