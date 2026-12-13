import { useState } from 'react';
import { Send, Download, Code2, Trash2, AlertCircle, Database } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ChatMessage, ProjectState } from '../types/analytics';
import { api, downloadCsvFile, downloadJsonFile } from '../services/api';

const PIE_COLORS = ['#4F46E5', '#0EA5E9', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6'];

const STARTER_QUESTIONS = [
  'What is the total revenue across all completed orders?',
  'Which customers have purchased the most by total revenue?',
  'Show me monthly revenue trends for 2026.',
  'Compare sales across different regions and segments.',
  'What are the top 10 performing products?',
  'How many records have missing values across our tables?',
];

interface DataChatPageProps {
  project: ProjectState;
  darkMode: boolean;
  onChatUpdated: (messages: ChatMessage[]) => void;
  onOpenInSql: (sql: string) => void;
  onToast: (type: 'success' | 'error' | 'info', title: string, detail?: string) => void;
}

export function DataChatPage({
  project,
  darkMode,
  onChatUpdated,
  onOpenInSql,
  onToast,
}: DataChatPageProps) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedSqlIds, setExpandedSqlIds] = useState<Record<string, boolean>>({});

  const handleAsk = async (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed || asking) return;
    setAsking(true);
    setErrorMsg(null);
    setQuestion('');

    try {
      const res = await api.askDataChat(project.id, trimmed);
      onChatUpdated([...project.chatHistory, res.userMessage, res.assistantMessage]);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to answer question.';
      setErrorMsg(message);
      onToast('error', 'AI Data Chat failed', message);
    } finally {
      setAsking(false);
    }
  };

  const handleClear = async () => {
    try {
      await api.clearChat(project.id);
      onChatUpdated([]);
      onToast('info', 'Conversation cleared');
    } catch (err) {
      onToast('error', 'Failed to clear chat', err instanceof Error ? err.message : undefined);
    }
  };

  const exportMessage = (msg: ChatMessage) => {
    if (msg.tableData && msg.tableData.rows.length > 0) {
      downloadCsvFile(`datamind_chat_result_${msg.id}.csv`, msg.tableData.columns, msg.tableData.rows);
    } else {
      downloadJsonFile(`datamind_chat_answer_${msg.id}.json`, msg);
    }
  };

  const axisColor = darkMode ? '#94A3B8' : '#64748B';
  const gridColor = darkMode ? '#1F2937' : '#E2E8F0';

  return (
    <div className="flex flex-col h-[calc(100vh-8.5rem)] max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            AI Data Chat
          </h1>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
            Ask questions in natural language. Gemini plans read-only SQL, executes it against your
            real datasets, and explains the verified results.
          </p>
        </div>

        {project.chatHistory.length > 0 && (
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear Thread
          </button>
        )}
      </div>

      {/* Messages Viewport */}
      <div className="flex-1 overflow-y-auto py-6 space-y-6">
        {project.chatHistory.length === 0 ? (
          <div className="py-6 space-y-6">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Database className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                <span>
                  Connected to {project.datasets.length} table{project.datasets.length === 1 ? '' : 's'}:{' '}
                  {project.datasets.map((d) => d.tableName).join(', ')}
                </span>
              </div>
              <h2 className="mt-2 text-base font-semibold text-slate-900 dark:text-slate-100">
                Try asking a question about your data
              </h2>
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {STARTER_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={asking || project.datasets.length === 0}
                    onClick={() => handleAsk(q)}
                    className="text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 hover:border-indigo-400 dark:hover:border-indigo-500 text-sm text-slate-700 dark:text-slate-200 transition-colors disabled:opacity-50"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          project.chatHistory.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              {msg.role === 'user' ? (
                <div className="max-w-xl rounded-xl bg-indigo-600 text-white px-4 py-3 text-sm leading-relaxed">
                  {msg.content}
                </div>
              ) : (
                <article className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                  {/* Answer Prose */}
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                        {msg.content}
                      </p>
                      {msg.explanation && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                          {msg.explanation}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => exportMessage(msg)}
                      aria-label="Export answer and data"
                      title="Export result"
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Lineage Metadata */}
                  {(msg.datasetsUsed?.length || msg.executionTimeMs !== undefined) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      {msg.datasetsUsed && msg.datasetsUsed.length > 0 && (
                        <span>
                          Tables: <span className="font-mono text-slate-700 dark:text-slate-300">{msg.datasetsUsed.join(', ')}</span>
                        </span>
                      )}
                      {msg.columnsUsed && msg.columnsUsed.length > 0 && (
                        <span>
                          · Columns: <span className="font-mono text-slate-700 dark:text-slate-300">{msg.columnsUsed.join(', ')}</span>
                        </span>
                      )}
                      {msg.executionTimeMs !== undefined && (
                        <span className="font-mono tabular-nums">· {msg.executionTimeMs} ms</span>
                      )}
                    </div>
                  )}

                  {/* Inline Auto-Generated Chart */}
                  {msg.chart && msg.tableData && msg.tableData.rows.length >= 2 && (
                    <div className="pt-2">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                        {msg.chart.title}
                      </div>
                      <div className="h-56 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          {msg.chart.chartType === 'line' ? (
                            <LineChart data={msg.tableData.rows}>
                              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                              <XAxis dataKey={msg.chart.xKey} tick={{ fill: axisColor, fontSize: 11 }} />
                              <YAxis tick={{ fill: axisColor, fontSize: 11 }} width={52} />
                              <Tooltip />
                              <Line type="monotone" dataKey={msg.chart.yKey} stroke="#4F46E5" strokeWidth={2} />
                            </LineChart>
                          ) : msg.chart.chartType === 'area' ? (
                            <AreaChart data={msg.tableData.rows}>
                              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                              <XAxis dataKey={msg.chart.xKey} tick={{ fill: axisColor, fontSize: 11 }} />
                              <YAxis tick={{ fill: axisColor, fontSize: 11 }} width={52} />
                              <Tooltip />
                              <Area type="monotone" dataKey={msg.chart.yKey} stroke="#4F46E5" fill="#4F46E5" fillOpacity={0.18} />
                            </AreaChart>
                          ) : msg.chart.chartType === 'pie' ? (
                            <PieChart>
                              <Tooltip />
                              <Pie
                                data={msg.tableData.rows.slice(0, 8)}
                                dataKey={msg.chart.yKey}
                                nameKey={msg.chart.xKey}
                                cx="50%"
                                cy="50%"
                                innerRadius={44}
                                outerRadius={78}
                              >
                                {msg.tableData.rows.slice(0, 8).map((_, i) => (
                                  <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                                ))}
                              </Pie>
                            </PieChart>
                          ) : msg.chart.chartType === 'scatter' ? (
                            <ScatterChart>
                              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} />
                              <XAxis dataKey={msg.chart.xKey} tick={{ fill: axisColor, fontSize: 11 }} />
                              <YAxis dataKey={msg.chart.yKey} tick={{ fill: axisColor, fontSize: 11 }} />
                              <Tooltip />
                              <Scatter data={msg.tableData.rows} fill="#4F46E5" />
                            </ScatterChart>
                          ) : (
                            <BarChart data={msg.tableData.rows}>
                              <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                              <XAxis dataKey={msg.chart.xKey} tick={{ fill: axisColor, fontSize: 11 }} />
                              <YAxis tick={{ fill: axisColor, fontSize: 11 }} width={52} />
                              <Tooltip />
                              <Bar dataKey={msg.chart.yKey} fill="#4F46E5" radius={[4, 4, 0, 0]} />
                            </BarChart>
                          )}
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}

                  {/* Result Data Table */}
                  {msg.tableData && msg.tableData.rows.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                            {msg.tableData.columns.map((c) => (
                              <th key={c} className="py-2 px-3 font-mono font-medium whitespace-nowrap">
                                {c}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                          {msg.tableData.rows.slice(0, 15).map((row, idx) => (
                            <tr key={idx}>
                              {msg.tableData!.columns.map((c) => (
                                <td
                                  key={c}
                                  className="py-2 px-3 font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200"
                                >
                                  {row[c] === null || row[c] === undefined ? 'null' : String(row[c])}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {msg.tableData.rowCount > 15 && (
                        <div className="px-3 py-1.5 text-xs text-slate-500 border-t border-slate-100 dark:border-slate-800">
                          Showing top 15 of {msg.tableData.rowCount} rows. Export CSV for full results.
                        </div>
                      )}
                    </div>
                  )}

                  {/* SQL Transparency Accordion */}
                  {msg.sql && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSqlIds((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
                      >
                        <Code2 className="w-3.5 h-3.5" />
                        <span>{expandedSqlIds[msg.id] ? 'Hide executed SQL' : 'Inspect executed SQL'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenInSql(msg.sql!)}
                        className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        Edit in SQL Builder
                      </button>
                    </div>
                  )}

                  {msg.sql && expandedSqlIds[msg.id] && (
                    <pre className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto whitespace-pre-wrap">
                      {msg.sql}
                    </pre>
                  )}
                </article>
              )}
            </div>
          ))
        )}

        {asking && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2.5 animate-pulse">
            <div className="h-3.5 w-48 bg-slate-200 dark:bg-slate-800 rounded" />
            <div className="h-3 w-full bg-slate-100 dark:bg-slate-800/70 rounded" />
            <div className="h-3 w-2/3 bg-slate-100 dark:bg-slate-800/70 rounded" />
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 flex items-start gap-3 text-sm text-red-800 dark:text-red-300"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <div>{errorMsg}</div>
          </div>
        )}
      </div>

      {/* Chat Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleAsk(question);
        }}
        className="pt-3 border-t border-slate-200 dark:border-slate-800 shrink-0"
      >
        <div className="flex items-center gap-2.5">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={asking || project.datasets.length === 0}
            placeholder="Ask a question about your datasets (e.g., Compare sales across regions)..."
            aria-label="Ask a natural-language question about your data"
            className="flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={asking || !question.trim() || project.datasets.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap"
          >
            <Send className="w-4 h-4" />
            <span>Ask</span>
          </button>
        </div>
      </form>
    </div>
  );
}
