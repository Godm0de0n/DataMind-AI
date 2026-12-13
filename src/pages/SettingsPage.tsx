import { useState } from 'react';
import { RotateCcw, Sun, Moon, Shield, Database, Trash2 } from 'lucide-react';
import type { ProjectState } from '../types/analytics';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';

interface SettingsPageProps {
  project: ProjectState;
  darkMode: boolean;
  onToggleTheme: () => void;
  onResetDemo: () => Promise<void>;
  onDeleteSampleDatasets: () => Promise<void>;
  onClearSession: () => Promise<void>;
}

export function SettingsPage({
  project,
  darkMode,
  onToggleTheme,
  onResetDemo,
  onDeleteSampleDatasets,
  onClearSession,
}: SettingsPageProps) {
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [confirmDeleteSampleOpen, setConfirmDeleteSampleOpen] = useState(false);
  const [confirmClearSessionOpen, setConfirmClearSessionOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [deletingSample, setDeletingSample] = useState(false);
  const [clearingSession, setClearingSession] = useState(false);

  const sampleCount = project.datasets.filter((d) => d.isDemo).length;

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
          Settings
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Configure workspace appearance, review analytical engine architecture, and manage your
          ephemeral session state.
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
            Query Engine &amp; Dialect Abstraction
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
            Session Privacy &amp; Governance
          </h2>
        </div>

        <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-400 list-disc list-inside leading-relaxed">
          <li>
            Session-limited storage: all workspaces and uploaded datasets live strictly in memory for
            the current page session and are never saved to disk. Reloading, closing the tab, or
            clearing your session immediately deletes every workspace and dataset.
          </li>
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
        </ul>
      </section>

      {/* Sample Dataset Management */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-xl">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Sample Dataset Management
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Each fresh session starts with the Retail Commerce sample dataset (Customers, Products,
            Orders, Payments). You can remove all sample tables at once or reload them anytime during this session.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {sampleCount > 0 && (
            <button
              type="button"
              disabled={deletingSample}
              onClick={() => setConfirmDeleteSampleOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{deletingSample ? 'Deleting...' : `Delete Sample Data (${sampleCount})`}</span>
            </button>
          )}
          <button
            type="button"
            disabled={resetting}
            onClick={() => setConfirmResetOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>
              {resetting ? 'Loading...' : sampleCount > 0 ? 'Reset Sample Data' : 'Load Sample Data'}
            </span>
          </button>
        </div>
      </section>

      {/* End / Clear Session */}
      <section className="rounded-xl border border-red-200/80 dark:border-red-900/50 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="max-w-xl">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Clear Current Session
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Immediately purge all workspaces, uploaded datasets, saved queries, chat messages, and
            metadata edits from memory and start a brand-new session.
          </p>
        </div>

        <button
          type="button"
          disabled={clearingSession}
          onClick={() => setConfirmClearSessionOpen(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-medium transition-colors disabled:opacity-50"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>{clearingSession ? 'Clearing Session...' : 'Clear Session'}</span>
        </button>
      </section>

      <ConfirmDialog
        open={confirmDeleteSampleOpen}
        title={`Delete all ${sampleCount} sample datasets?`}
        description="Removes all preloaded sample datasets, sample relationships, and sample queries from this workspace at once."
        confirmLabel="Delete Sample Data"
        destructive
        onCancel={() => setConfirmDeleteSampleOpen(false)}
        onConfirm={async () => {
          setConfirmDeleteSampleOpen(false);
          setDeletingSample(true);
          try {
            await onDeleteSampleDatasets();
          } finally {
            setDeletingSample(false);
          }
        }}
      />

      <ConfirmDialog
        open={confirmResetOpen}
        title={sampleCount > 0 ? 'Reset Retail Commerce sample dataset?' : 'Load Retail Commerce sample dataset?'}
        description="Loads the four interconnected retail tables (Customers, Products, Orders, Payments) into this session workspace."
        confirmLabel={sampleCount > 0 ? 'Reset Sample Data' : 'Load Sample Data'}
        destructive={sampleCount > 0}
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

      <ConfirmDialog
        open={confirmClearSessionOpen}
        title="Clear this session?"
        description="Every workspace, uploaded dataset, chat message, and SQL query in this session will be permanently erased from memory."
        confirmLabel="Clear Session"
        destructive
        onCancel={() => setConfirmClearSessionOpen(false)}
        onConfirm={async () => {
          setConfirmClearSessionOpen(false);
          setClearingSession(true);
          try {
            await onClearSession();
          } finally {
            setClearingSession(false);
          }
        }}
      />
    </div>
  );
}
