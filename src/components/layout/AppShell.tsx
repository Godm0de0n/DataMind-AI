import { useState, type ReactNode } from 'react';
import {
  LayoutDashboard,
  Database,
  MessageSquare,
  Code2,
  GitBranch,
  Network,
  Lightbulb,
  ShieldCheck,
  PenLine,
  Settings,
  Sun,
  Moon,
  Upload,
  Menu,
  X,
  Plus,
  FolderKanban,
  Trash2,
} from 'lucide-react';
import type { NavigationView, ProjectState, ProjectSummary } from '../../types/analytics';
import { ConfirmDialog } from '../ui/ConfirmDialog';

interface AppShellProps {
  activeView: NavigationView;
  onNavigate: (view: NavigationView) => void;
  projects: ProjectSummary[];
  currentProject: ProjectState | null;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (name: string, description: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onClearSession: () => Promise<void>;
  darkMode: boolean;
  onToggleTheme: () => void;
  children: ReactNode;
}

const NAV_ITEMS: { id: NavigationView; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'datasets', label: 'My Datasets', icon: Database },
  { id: 'chat', label: 'AI Data Chat', icon: MessageSquare },
  { id: 'sql', label: 'SQL Builder', icon: Code2 },
  { id: 'relationships', label: 'Suggested Relationships', icon: GitBranch },
  { id: 'erd', label: 'Relationship Map', icon: Network },
  { id: 'insights', label: 'AI Insights', icon: Lightbulb },
  { id: 'quality', label: 'Data Quality', icon: ShieldCheck },
  { id: 'review', label: 'Review & Refine', icon: PenLine },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function AppShell({
  activeView,
  onNavigate,
  projects,
  currentProject,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
  onClearSession,
  darkMode,
  onToggleTheme,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [deleteProjectOpen, setDeleteProjectOpen] = useState(false);
  const [deletingProject, setDeletingProject] = useState(false);
  const [clearSessionOpen, setClearSessionOpen] = useState(false);
  const [clearingSession, setClearingSession] = useState(false);
  const [projName, setProjName] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [creating, setCreating] = useState(false);

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === activeView)?.label ?? 'Overview';
  const hasSampleDatasets = Boolean(currentProject?.datasets.some((d) => d.isDemo));

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projName.trim()) return;
    setCreating(true);
    try {
      await onCreateProject(projName.trim(), projDesc.trim());
      setProjName('');
      setProjDesc('');
      setNewProjectOpen(false);
    } finally {
      setCreating(false);
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full">
      {/* Brand header */}
      <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate('overview');
            setMobileMenuOpen(false);
          }}
          className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap focus:outline-none"
        >
          DataMind AI
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Workspace / Project Selector */}
      <div className="px-3.5 py-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between mb-1.5 px-1">
          <label
            htmlFor="workspace-select"
            className="text-xs font-medium text-slate-500 dark:text-slate-400"
          >
            Workspace
          </label>
          <button
            type="button"
            onClick={() => setNewProjectOpen(true)}
            aria-label="Create new project"
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            <Plus className="w-3.5 h-3.5" />
            New
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <select
            id="workspace-select"
            value={currentProject?.id ?? ''}
            onChange={(e) => onSelectProject(e.target.value)}
            className="flex-1 min-w-0 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {currentProject && !currentProject.isDemo && (
            <button
              type="button"
              disabled={deletingProject}
              onClick={() => setDeleteProjectOpen(true)}
              aria-label={`Delete workspace ${currentProject.name}`}
              title={`Delete workspace ${currentProject.name}`}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors shrink-0 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        {currentProject && (
          <p className="mt-1.5 px-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {currentProject.datasets.length} datasets ·{' '}
            {currentProject.datasets.reduce((s, d) => s + d.rowCount, 0).toLocaleString()} rows
          </p>
        )}
      </div>

      {/* Primary Sidebar Navigation */}
      <nav aria-label="Main Navigation" className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id);
                setMobileMenuOpen(false);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400 dark:text-slate-500'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Subtle footer controls */}
      <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex items-center justify-between gap-2">
          <span>Session-only · Not saved</span>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{darkMode ? 'Light' : 'Dark'}</span>
          </button>
        </div>
        <button
          type="button"
          disabled={clearingSession}
          onClick={() => setClearSessionOpen(true)}
          className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors disabled:opacity-50"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>{clearingSession ? 'Clearing Session...' : 'Clear Session'}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] z-30">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[85vw] bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800 h-full z-10">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        {/* Top Header */}
        <header className="sticky top-0 z-20 h-14 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                {currentProject?.name ?? 'DataMind AI'}
              </span>
              <span aria-hidden="true" className="hidden sm:inline text-slate-300 dark:text-slate-700">
                /
              </span>
              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                {activeNavLabel}
              </span>
              {hasSampleDatasets && (
                <span className="hidden md:inline text-xs text-amber-700 dark:text-amber-400 font-medium">
                  · Sample Data
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => onNavigate('datasets')}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Data</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* New Project Modal */}
      {newProjectOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-project-title"
        >
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl"
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <FolderKanban className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h2 id="new-project-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Create New Workspace
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setNewProjectOpen(false)}
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label
                  htmlFor="new-project-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Workspace Name
                </label>
                <input
                  id="new-project-name"
                  type="text"
                  required
                  value={projName}
                  onChange={(e) => setProjName(e.target.value)}
                  placeholder="e.g., Q4 SaaS Revenue Analysis"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                />
              </div>

              <div>
                <label
                  htmlFor="new-project-desc"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Description
                </label>
                <textarea
                  id="new-project-desc"
                  rows={3}
                  value={projDesc}
                  onChange={(e) => setProjDesc(e.target.value)}
                  placeholder="Optional summary of the datasets and goals for this project..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500"
                />
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setNewProjectOpen(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating || !projName.trim()}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50"
              >
                {creating ? 'Creating...' : 'Create Workspace'}
              </button>
            </div>
          </form>
        </div>
      )}
      <ConfirmDialog
        open={deleteProjectOpen && Boolean(currentProject && !currentProject.isDemo)}
        title={`Delete workspace "${currentProject?.name}"?`}
        description="This immediately removes the workspace and all datasets, queries, and chat history inside it from memory."
        confirmLabel="Delete Workspace"
        destructive
        onCancel={() => setDeleteProjectOpen(false)}
        onConfirm={async () => {
          if (!currentProject) return;
          const targetId = currentProject.id;
          setDeleteProjectOpen(false);
          setDeletingProject(true);
          try {
            await onDeleteProject(targetId);
          } finally {
            setDeletingProject(false);
          }
        }}
      />

      <ConfirmDialog
        open={clearSessionOpen}
        title="Clear this session?"
        description="All workspaces, uploaded datasets, SQL queries, chat history, and edits in this session will be permanently deleted from memory. Nothing is saved."
        confirmLabel="Clear Session"
        destructive
        onCancel={() => setClearSessionOpen(false)}
        onConfirm={async () => {
          setClearSessionOpen(false);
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
