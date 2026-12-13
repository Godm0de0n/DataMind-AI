import { useState } from 'react';
import { RotateCcw, Sun, Moon, Shield, Database } from 'lucide-react';
import type { ProjectState } from '../types/analytics';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';

interface SettingsPageProps {
  project: ProjectState;
  darkMode: boolean;
  onToggleTheme: () => void;
  onResetDemo: () => Promise<void>;
}

export function SettingsPage({
  project,
  darkMode,
  onToggleTheme,
  onResetDemo,
}: SettingsPageProps) {
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Settings
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Configure workspace appearance, review analytical engine architecture, and manage sample
          workspace state.
        </p>
      </div>

      {/* Appearance */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Appearance</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Switch between Light and Dark interface themes across charts, tables, SQL editor, and ER diagrams.
          </p>
        </div>

        <div className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
          <button
            type="button"
            onClick={() => {
              if (darkMode) onToggleTheme();
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              !darkMode
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            Light Mode
          </button>
          <button
            type="button"
            onClick={() => {
              if (!darkMode) onToggleTheme();
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              darkMode
                ? 'bg-slate-900 text-slate-100 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            Dark Mode
          </button>
        </div>
      </section>

      {/* Analytical Query Engine Architecture */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Query Engine & Dialect Abstraction
          </h2>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Active Engine</dt>
            <dd className="mt-1 font-mono font-medium text-slate-900 dark:text-slate-100">
              {project.engineInfo.name}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500 dark:text-slate-400">Active SQL Dialect</dt>
            <dd className="mt-1 font-mono font-medium text-slate-900 dark:text-slate-100">
              {project.engineInfo.dialect}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-slate-500 dark:text-slate-400">Pluggable Connector Targets</dt>
            <dd className="mt-1 text-slate-700 dark:text-slate-300">
              {project.engineInfo.supportedConnectors.join(' · ')}
            </dd>
          </div>
        </dl>
      </section>

      {/* Security & Resource Guardrails */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Shield className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Data Governance & Security Guardrails
          </h2>
        </div>

        <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-400 list-disc list-inside leading-relaxed">
          <li>
            Read-only SQL execution enforced on the backend: only single <span className="font-mono">SELECT</span>,{' '}
            <span className="font-mono">WITH</span>, and <span className="font-mono">EXPLAIN</span> statements are permitted.
          </li>
          <li>
            Privacy-first AI context: full datasets stay on the backend analytical engine; Gemini receives only compact schema metadata, statistical profiles, and aggregated query results.
          </li>
          <li>
            Upload limits: up to 10 files per batch, 25 MB per file, validated extensions (CSV, Parquet, JSON, XML, XLSX, XLS).
          </li>
          <li>
            Original uploaded data is immutable; all metadata corrections are layered separately in Review &amp; Refine.
          </li>
        </ul>
      </section>

      {/* Demo Workspace Reset */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Reset Retail Commerce Sample Workspace
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Restore the original Customers, Products, Orders, and Payments sample datasets,
            relationships, and saved SQL queries.
          </p>
        </div>

        <button
          type="button"
          disabled={resetting}
          onClick={() => setConfirmResetOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>{resetting ? 'Resetting...' : 'Reset Sample Data'}</span>
        </button>
      </section>

      <ConfirmDialog
        open={confirmResetOpen}
        title="Reset Retail Commerce Demo workspace?"
        description="Any edits, uploaded files, or chat messages added to the sample workspace will be reset to the initial four retail tables."
        confirmLabel="Reset Sample Workspace"
        destructive
        onCancel={() => setConfirmResetOpen(false)}
        onConfirm={async () => {
          setConfirmResetOpen(false);
          setResetting(true);
          try {
            await onResetDemo();
          } finally {
            setResetting(false);
          }
        }}
      />
    </div>
  );
}
