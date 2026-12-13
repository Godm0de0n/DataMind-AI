import { useCallback, useEffect, useState } from 'react';
import type {
  ChatMessage,
  DashboardChartSpec,
  DataQualityIssue,
  NavigationView,
  ProjectState,
  ProjectSummary,
  Relationship,
  SavedQuery,
} from './types/analytics';
import { api } from './services/api';
import { AppShell } from './components/layout/AppShell';
import { ToastStack, type ToastMessage } from './components/ui/Toast';
import { OverviewPage } from './pages/OverviewPage';
import { DatasetsPage } from './pages/DatasetsPage';
import { DataChatPage } from './pages/DataChatPage';
import { SqlBuilderPage } from './pages/SqlBuilderPage';
import { RelationshipsPage } from './pages/RelationshipsPage';
import { RelationshipMapPage } from './pages/RelationshipMapPage';
import { InsightsPage } from './pages/InsightsPage';
import { DataQualityPage } from './pages/DataQualityPage';
import { ReviewRefinePage } from './pages/ReviewRefinePage';
import { SettingsPage } from './pages/SettingsPage';

export default function App() {
  const [activeView, setActiveView] = useState<NavigationView>('overview');
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<ProjectState | null>(null);
  const [charts, setCharts] = useState<DashboardChartSpec[]>([]);
  const [qualityIssues, setQualityIssues] = useState<DataQualityIssue[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingSql, setPendingSql] = useState<string | undefined>(undefined);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('datamind-theme') === 'dark';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('datamind-theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage error
    }
  }, [darkMode]);

  const addToast = useCallback(
    (type: 'success' | 'error' | 'info', title: string, detail?: string) => {
      const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, title, detail }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4500);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const loadProject = useCallback(async (projectId: string) => {
    setLoading(true);
    setLoadError(null);
    try {
      const [listRes, projRes] = await Promise.all([
        api.listProjects(),
        api.getProject(projectId),
      ]);
      setProjects(listRes.projects);
      setProject(projRes.project);
      setCharts(projRes.charts);
      setQualityIssues(projRes.qualityIssues);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load workspace.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const listRes = await api.listProjects();
        setProjects(listRes.projects);
        const initialId = listRes.projects[0]?.id ?? 'demo-retail-commerce';
        const projRes = await api.getProject(initialId);
        setProject(projRes.project);
        setCharts(projRes.charts);
        setQualityIssues(projRes.qualityIssues);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Failed to initialize DataMind AI.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleCreateProject = async (name: string, description: string) => {
    try {
      const res = await api.createProject(name, description);
      const listRes = await api.listProjects();
      setProjects(listRes.projects);
      setProject(res.project);
      setCharts([]);
      setQualityIssues([]);
      setActiveView('datasets');
      addToast('success', `Workspace "${res.project.name}" created`, 'Upload your datasets to begin.');
    } catch (err) {
      addToast('error', 'Failed to create workspace', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    try {
      const targetName = projects.find((p) => p.id === projectId)?.name ?? 'Workspace';
      const res = await api.deleteProject(projectId);
      setProjects(res.projects);
      const nextId = res.projects[0]?.id ?? 'demo-retail-commerce';
      const projRes = await api.getProject(nextId);
      setProject(projRes.project);
      setCharts(projRes.charts);
      setQualityIssues(projRes.qualityIssues);
      setActiveView('overview');
      addToast('info', `Workspace "${targetName}" deleted`);
    } catch (err) {
      addToast('error', 'Failed to delete workspace', err instanceof Error ? err.message : undefined);
    }
  };

  const handleUploadFiles = async (files: File[], replaceDatasetId?: string) => {
    if (!project) return;
    try {
      const res = await api.uploadFiles(project.id, files, replaceDatasetId);
      setProject(res.project);
      setCharts(res.charts);
      setQualityIssues(res.qualityIssues);
      const listRes = await api.listProjects();
      setProjects(listRes.projects);
      addToast(
        'success',
        replaceDatasetId
          ? 'Dataset replaced and re-profiled'
          : `Uploaded ${files.length} dataset${files.length > 1 ? 's' : ''}`,
        res.warnings[0] || 'Schemas profiled, SQL tables indexed, and relationships updated.'
      );
    } catch (err) {
      addToast('error', 'Upload failed', err instanceof Error ? err.message : 'Could not parse file.');
    }
  };

  const handleDeleteDataset = async (datasetId: string) => {
    if (!project) return;
    try {
      const res = await api.deleteDataset(project.id, datasetId);
      setProject(res.project);
      setCharts(res.charts);
      setQualityIssues(res.qualityIssues);
      const listRes = await api.listProjects();
      setProjects(listRes.projects);
      addToast('info', 'Dataset removed from workspace');
    } catch (err) {
      addToast('error', 'Delete failed', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeleteSampleDatasets = async () => {
    if (!project) return;
    try {
      const res = await api.deleteSampleDatasets(project.id);
      setProject(res.project);
      setCharts(res.charts);
      setQualityIssues(res.qualityIssues);
      const listRes = await api.listProjects();
      setProjects(listRes.projects);
      addToast(
        'info',
        `Removed ${res.removedCount} sample dataset${res.removedCount === 1 ? '' : 's'}`,
        'Workspace is now clear for your own files.'
      );
    } catch (err) {
      addToast('error', 'Failed to delete sample datasets', err instanceof Error ? err.message : undefined);
    }
  };

  const handleClearSession = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      await api.clearSession();
      const listRes = await api.listProjects();
      setProjects(listRes.projects);
      const initialId = listRes.projects[0]?.id ?? 'demo-retail-commerce';
      const projRes = await api.getProject(initialId);
      setProject(projRes.project);
      setCharts(projRes.charts);
      setQualityIssues(projRes.qualityIssues);
      setPendingSql(undefined);
      setActiveView('overview');
      addToast(
        'info',
        'Session cleared',
        'All previous workspaces and datasets were permanently wiped. Started a fresh sample session.'
      );
    } catch (err) {
      addToast('error', 'Failed to clear session', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateInsights = async () => {
    if (!project) return;
    try {
      const res = await api.generateInsights(project.id);
      setProject((prev) => (prev ? { ...prev, insights: res.insights } : prev));
      addToast('success', 'Gemini insights updated', `Generated grounded insights from ${project.datasets.length} datasets.`);
    } catch (err) {
      addToast('error', 'Could not generate Gemini insights', err instanceof Error ? err.message : undefined);
    }
  };

  const handleResetDemo = async () => {
    try {
      const res = await api.resetDemo();
      setProject(res.project);
      setCharts(res.charts);
      setQualityIssues(res.qualityIssues);
      const listRes = await api.listProjects();
      setProjects(listRes.projects);
      setActiveView('overview');
      addToast('success', 'Sample dataset loaded');
    } catch (err) {
      addToast('error', 'Reset failed', err instanceof Error ? err.message : undefined);
    }
  };

  const handleOpenSql = (sqlText: string) => {
    setPendingSql(sqlText);
    setActiveView('sql');
  };

  const handleRelationshipsUpdated = (rels: Relationship[]) => {
    setProject((prev) => (prev ? { ...prev, relationships: rels } : prev));
  };

  const handleSavedQueriesUpdated = (savedQueries: SavedQuery[]) => {
    setProject((prev) => (prev ? { ...prev, savedQueries } : prev));
  };

  const handleChatUpdated = (chatHistory: ChatMessage[]) => {
    setProject((prev) => (prev ? { ...prev, chatHistory } : prev));
  };

  return (
    <AppShell
      activeView={activeView}
      onNavigate={setActiveView}
      projects={projects}
      currentProject={project}
      onSelectProject={(id) => loadProject(id)}
      onCreateProject={handleCreateProject}
      onDeleteProject={handleDeleteProject}
      onClearSession={handleClearSession}
      darkMode={darkMode}
      onToggleTheme={() => setDarkMode((d) => !d)}
    >
      {loading && !project ? (
        <div className="space-y-6 animate-pulse">
          <div className="h-8 w-64 rounded-lg bg-slate-200 dark:bg-slate-800" />
          <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-24 rounded-xl bg-slate-200/80 dark:bg-slate-800/70" />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="h-80 rounded-xl bg-slate-200/70 dark:bg-slate-800/60" />
            <div className="h-80 rounded-xl bg-slate-200/70 dark:bg-slate-800/60" />
          </div>
        </div>
      ) : loadError || !project ? (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-white dark:bg-slate-900 p-8 text-center max-w-lg mx-auto mt-10">
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Unable to load workspace
          </h1>
          <p className="mt-2 text-sm text-red-600 dark:text-red-400">{loadError}</p>
          <button
            type="button"
            onClick={() => loadProject('demo-retail-commerce')}
            className="mt-4 px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          {activeView === 'overview' && (
            <OverviewPage
              project={project}
              charts={charts}
              darkMode={darkMode}
              onNavigate={setActiveView}
              onOpenSql={handleOpenSql}
              onGenerateInsights={handleGenerateInsights}
              onDeleteSampleDatasets={handleDeleteSampleDatasets}
              onReloadSample={handleResetDemo}
            />
          )}

          {activeView === 'datasets' && (
            <DatasetsPage
              project={project}
              onUploadFiles={handleUploadFiles}
              onDeleteDataset={handleDeleteDataset}
              onDeleteSampleDatasets={handleDeleteSampleDatasets}
              onReloadSample={handleResetDemo}
            />
          )}

          {activeView === 'chat' && (
            <DataChatPage
              project={project}
              darkMode={darkMode}
              onChatUpdated={handleChatUpdated}
              onOpenInSql={handleOpenSql}
              onToast={addToast}
            />
          )}

          {activeView === 'sql' && (
            <SqlBuilderPage
              project={project}
              initialSql={pendingSql}
              onSavedQueriesChange={handleSavedQueriesUpdated}
              onToast={addToast}
            />
          )}

          {activeView === 'relationships' && (
            <RelationshipsPage
              project={project}
              onRelationshipsUpdated={handleRelationshipsUpdated}
              onNavigate={setActiveView}
              onToast={addToast}
            />
          )}

          {activeView === 'erd' && (
            <RelationshipMapPage
              project={project}
              darkMode={darkMode}
              onRelationshipsUpdated={handleRelationshipsUpdated}
              onPositionsSaved={(positions) =>
                setProject((prev) => (prev ? { ...prev, erdPositions: positions } : prev))
              }
              onToast={addToast}
            />
          )}

          {activeView === 'insights' && (
            <InsightsPage
              project={project}
              onGenerateInsights={handleGenerateInsights}
              onNavigate={setActiveView}
            />
          )}

          {activeView === 'quality' && (
            <DataQualityPage
              project={project}
              qualityIssues={qualityIssues}
              onOpenInSql={handleOpenSql}
              onToast={addToast}
            />
          )}

          {activeView === 'review' && (
            <ReviewRefinePage
              project={project}
              onProjectUpdated={(nextProj) => setProject(nextProj)}
              onToast={addToast}
            />
          )}

          {activeView === 'settings' && (
            <SettingsPage
              project={project}
              darkMode={darkMode}
              onToggleTheme={() => setDarkMode((d) => !d)}
              onResetDemo={handleResetDemo}
              onDeleteSampleDatasets={handleDeleteSampleDatasets}
              onClearSession={handleClearSession}
            />
          )}
        </>
      )}

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </AppShell>
  );
}
