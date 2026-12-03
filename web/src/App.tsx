import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Globe,
  Moon,
  Plus,
  Search,
  Settings2,
  Share2,
  SlidersHorizontal,
  Sun,
  Terminal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { CommandPalette } from './components/CommandPalette';
import {
  CollectionSettingsModal,
  ConfirmDeleteModal,
  EnvironmentModal,
  ImportExportModal,
  NewCollectionModal,
  NewRequestModal,
  OnlineShareModal,
} from './components/Modals';
import { RequestPane, type StreamEventItem } from './components/RequestPane';
import { ResponsePane } from './components/ResponsePane';
import {
  Button,
  CustomSelect,
  Input,
  ToastContainer,
  type ToastItem,
} from './components/ui';
import { api } from './lib/api';
import { cn, getMethodColor } from './lib/utils';
import type {
  CollectionConfig,
  ExecutionResult,
  RequestSpec,
  WorkspacePayload,
} from './types';

function reqKey(r: Pick<RequestSpec, 'collection' | 'id'>): string {
  return `${r.collection}/${r.id}`;
}

export function App() {
  const [workspace, setWorkspace] = useState<WorkspacePayload | null>(null);
  const [activeEnv, setActiveEnv] = useState<string>('local');
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeTabKey, setActiveTabKey] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, RequestSpec>>({});
  const [dirtyMap, setDirtyMap] = useState<Record<string, boolean>>({});
  const [resultsByKey, setResultsByKey] = useState<Record<string, ExecutionResult>>({});
  const [runtimeVars, setRuntimeVars] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<ExecutionResult[]>([]);
  const [sending, setSending] = useState(false);

  const [sidebarQuery, setSidebarQuery] = useState('');
  const [collapsedCols, setCollapsedCols] = useState<Record<string, boolean>>({});

  // Split pane vertical ratio (%)
  const [splitPercent, setSplitPercent] = useState(50);
  const workbenchRef = useRef<HTMLDivElement>(null);
  const draggingSplit = useRef(false);

  // Modals, toasts & theme
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem('teskur-theme');
    if (saved) return saved === 'dark';
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [newCollectionOpen, setNewCollectionOpen] = useState(false);
  const [newRequestCol, setNewRequestCol] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: 'request' | 'collection';
    title: string;
    subtitle: string;
    req?: RequestSpec;
  } | null>(null);
  const [editingCollection, setEditingCollection] = useState<CollectionConfig | null>(null);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Live WS/SSE streams
  const wsRef = useRef<WebSocket | null>(null);
  const sseRef = useRef<EventSource | null>(null);
  const [streamConnected, setStreamConnected] = useState(false);
  const [streamMessages, setStreamMessages] = useState<StreamEventItem[]>([]);

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2600);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('teskur-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const refreshWorkspace = useCallback(async () => {
    try {
      setLoadError(null);
      const data = await api.getWorkspace();
      setWorkspace(data);
      setActiveEnv((prev) =>
        data.environments.some((e) => e.name === prev)
          ? prev
          : data.config.defaultEnvironment || data.environments[0]?.name || 'local',
      );
      if (data.requests.length > 0) {
        setOpenTabs((tabs) => {
          if (tabs.length > 0) return tabs;
          const firstKey = reqKey(data.requests[0]);
          setActiveTabKey(firstKey);
          return [firstKey];
        });
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const refreshHistory = useCallback(async () => {
    const res = await api.getHistory(undefined, 60);
    setHistory(res.items);
  }, []);

  useEffect(() => {
    void refreshWorkspace();
    void refreshHistory();

    const es = new EventSource('/api/workspace/events');
    es.addEventListener('workspace-changed', () => {
      void refreshWorkspace();
    });
    return () => es.close();
  }, [refreshWorkspace, refreshHistory]);

  const activeRequest: RequestSpec | null = useMemo(() => {
    if (!activeTabKey || !workspace) return null;
    if (drafts[activeTabKey]) return drafts[activeTabKey];
    return workspace.requests.find((r) => reqKey(r) === activeTabKey) ?? null;
  }, [activeTabKey, drafts, workspace]);

  const activeEnvVars = useMemo(() => {
    const env = workspace?.environments.find((e) => e.name === activeEnv);
    return { ...(env?.merged ?? {}), ...runtimeVars };
  }, [workspace, activeEnv, runtimeVars]);

  const selectRequest = useCallback((req: RequestSpec) => {
    const key = reqKey(req);
    setOpenTabs((prev) => (prev.includes(key) ? prev : [...prev, key]));
    setActiveTabKey(key);
  }, []);

  const closeTab = (key: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setOpenTabs((prev) => {
      const next = prev.filter((k) => k !== key);
      if (activeTabKey === key) {
        setActiveTabKey(next[next.length - 1] ?? null);
      }
      return next;
    });
  };

  const handleRequestChange = (next: RequestSpec) => {
    if (!activeTabKey) return;
    setDrafts((prev) => ({ ...prev, [activeTabKey]: next }));
    setDirtyMap((prev) => ({ ...prev, [activeTabKey]: true }));
  };

  const handleSave = useCallback(async () => {
    if (!activeRequest || !activeTabKey) return;
    const saved = await api.saveRequest(activeRequest);
    const savedKey = reqKey(saved);
    setDirtyMap((prev) => ({ ...prev, [activeTabKey]: false, [savedKey]: false }));
    setDrafts((prev) => {
      const copy = { ...prev };
      delete copy[activeTabKey];
      copy[savedKey] = saved;
      return copy;
    });
    await refreshWorkspace();
    notify(`Saved ${saved.collection}/${saved.id}.yaml`, 'success');
  }, [activeRequest, activeTabKey, refreshWorkspace, notify]);

  const handleSend = useCallback(async () => {
    if (!activeRequest || !activeTabKey) return;
    setSending(true);
    try {
      const { result, runtimeVars: nextRuntime } = await api.runRequest(
        activeRequest,
        activeEnv,
        runtimeVars,
      );
      setRuntimeVars(nextRuntime);
      setResultsByKey((prev) => ({ ...prev, [activeTabKey]: result }));
      void refreshHistory();
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setSending(false);
    }
  }, [activeRequest, activeTabKey, activeEnv, runtimeVars, refreshHistory, notify]);

  const disconnectStream = useCallback(() => {
    wsRef.current?.close();
    wsRef.current = null;
    sseRef.current?.close();
    sseRef.current = null;
    setStreamConnected(false);
  }, []);

  const connectStream = useCallback(() => {
    if (!activeRequest) return;
    disconnectStream();
    setStreamMessages([]);

    const pushMsg = (direction: StreamEventItem['direction'], payload: string) => {
      setStreamMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random()}`,
          direction,
          payload,
          at: new Date().toISOString(),
        },
      ]);
    };

    if (activeRequest.protocol === 'websocket') {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws-proxy?target=${encodeURIComponent(activeRequest.url)}&env=${encodeURIComponent(activeEnv)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => setStreamConnected(true);
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.type === 'system') pushMsg('system', `${data.event} ${data.url ?? ''}`);
          else if (data.type === 'error') pushMsg('system', `Error: ${data.message}`);
          else pushMsg('in', data.payload ?? ev.data);
        } catch {
          pushMsg('in', String(ev.data));
        }
      };
      ws.onclose = () => {
        setStreamConnected(false);
        pushMsg('system', 'WebSocket disconnected');
      };
    } else if (activeRequest.protocol === 'sse') {
      const sseUrl = `/api/sse-proxy?url=${encodeURIComponent(activeRequest.url)}&env=${encodeURIComponent(activeEnv)}`;
      const es = new EventSource(sseUrl);
      sseRef.current = es;
      setStreamConnected(true);
      pushMsg('system', `Subscribed to SSE stream: ${activeRequest.url}`);

      es.onmessage = (ev) => {
        pushMsg('in', ev.data);
      };
      es.onerror = () => {
        pushMsg('system', 'SSE stream closed or errored');
        setStreamConnected(false);
        es.close();
      };
    }
  }, [activeRequest, activeEnv, disconnectStream]);

  const sendWsMessage = (payload: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(payload);
      setStreamMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-${Math.random()}`,
          direction: 'out',
          payload,
          at: new Date().toISOString(),
        },
      ]);
    }
  };

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleSend();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave, handleSend]);

  // Split pane dragging
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingSplit.current || !workbenchRef.current) return;
      const rect = workbenchRef.current.getBoundingClientRect();
      const pct = ((e.clientY - rect.top) / rect.height) * 100;
      setSplitPercent(Math.min(78, Math.max(22, pct)));
    };
    const onUp = () => {
      draggingSplit.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const filteredRequests = useMemo(() => {
    if (!workspace) return [];
    const q = sidebarQuery.trim().toLowerCase();
    if (!q) return workspace.requests;
    return workspace.requests.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.url.toLowerCase().includes(q) ||
        r.method.toLowerCase().includes(q),
    );
  }, [workspace, sidebarQuery]);

  if (!workspace) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] p-6 text-center">
        {loadError ? (
          <>
            <div className="text-sm font-semibold text-rose-600 dark:text-rose-400">
              Failed to load workspace
            </div>
            <p className="max-w-md font-mono text-xs text-[var(--text-muted)]">{loadError}</p>
            <Button variant="primary" size="sm" onClick={() => void refreshWorkspace()}>
              Retry
            </Button>
          </>
        ) : (
          <div className="text-xs text-[var(--text-muted)]">Loading teskur workspace...</div>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Top Precision Studio Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-indigo-700 text-white shadow-xs">
              <Terminal className="h-3.5 w-3.5" />
            </div>
            <span className="text-sm font-bold tracking-tight">teskur</span>
          </div>
          <span className="text-[var(--border-strong)]">/</span>
          <span className="text-xs font-medium text-[var(--text-secondary)]">
            {workspace.config.name}
          </span>
          <span
            className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300"
            title="Live .teskur/ YAML sync active"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Git-first
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setPaletteOpen(true)}
            className="hidden md:flex items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            <Search className="h-3 w-3" />
            <span>Jump to endpoint or command...</span>
            <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.2 font-mono text-[10px]">
              ⌘K
            </kbd>
          </button>

          {/* Environment Switcher */}
          <div className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] pl-2 pr-1 py-0.5">
            <Globe className="h-3 w-3 text-[var(--accent)]" />
            <CustomSelect
              compact
              value={activeEnv}
              onChange={(env) => {
                setActiveEnv(env);
                notify(`Switched environment to "${env}"`, 'info');
              }}
              options={workspace.environments.map((e) => ({
                value: e.name,
                label: e.name,
                colorClass: 'font-mono',
              }))}
              className="w-28 [&_button]:border-none [&_button]:bg-transparent"
            />
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setEnvModalOpen(true)}
              title="Manage Environments & Secrets"
              className="h-6 w-6 p-0"
            >
              <SlidersHorizontal className="h-3 w-3" />
            </Button>
          </div>

          <Button variant="secondary" size="sm" onClick={() => setImportModalOpen(true)}>
            <Upload className="h-3.5 w-3.5" />
            Import / Export
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => setShareModalOpen(true)}
            className={cn(
              workspace.serverInfo?.shareMode &&
                'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
            )}
          >
            {workspace.serverInfo?.shareMode ? (
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            ) : (
              <Share2 className="h-3.5 w-3.5" />
            )}
            {workspace.serverInfo?.isRemoteViewer
              ? `Remote (${workspace.serverInfo.shareAccessMode ?? 'readonly'})`
              : workspace.serverInfo?.shareMode
                ? 'Live Online'
                : 'Share Online'}
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => setDarkMode((v) => !v)}
            title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="w-8 px-0"
          >
            {darkMode ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </header>

      {/* Main Split Body */}
      <div className="flex flex-1 min-h-0">
        {/* Left Collection Sidebar */}
        <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
          <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] p-2.5">
            <div className="relative flex-1">
              <Search className="absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-[var(--text-muted)]" />
              <Input
                value={sidebarQuery}
                onChange={(e) => setSidebarQuery(e.target.value)}
                placeholder="Filter endpoints..."
                className="pl-7 h-7 text-[11px] bg-[var(--bg-surface)]"
              />
            </div>
            <Button
              variant="secondary"
              size="xs"
              onClick={() => setNewRequestCol(workspace.collections[0]?.id || 'core')}
              title="New Request"
              className="h-7 w-7 p-0"
            >
              <Plus className="h-3.5 w-3.5" />
            </Button>
            <Button
              variant="secondary"
              size="xs"
              onClick={() => setNewCollectionOpen(true)}
              title="New Collection"
              className="h-7 w-7 p-0"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {workspace.collections.map((col) => {
              const colRequests = filteredRequests.filter((r) => r.collection === col.id);
              const collapsed = collapsedCols[col.id];
              return (
                <div key={col.id} className="space-y-0.5">
                  <div className="group flex items-center justify-between rounded-lg px-2 py-1 hover:bg-[var(--bg-muted)]/80 transition-colors">
                    <button
                      onClick={() =>
                        setCollapsedCols((prev) => ({ ...prev, [col.id]: !prev[col.id] }))
                      }
                      className="flex flex-1 items-center gap-1.5 text-left text-xs font-semibold text-[var(--text-secondary)] cursor-pointer min-w-0"
                    >
                      {collapsed ? (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      )}
                      <span className="truncate">{col.name}</span>
                      <span className="ml-auto font-mono text-[10px] tabular-nums text-[var(--text-muted)] pr-1">
                        {colRequests.length}
                      </span>
                    </button>
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={() => setNewRequestCol(col.id)}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                        title="Add request to collection"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                      <button
                        onClick={() => setEditingCollection(col)}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                        title="Collection Auth & 401 Hook"
                      >
                        <Settings2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {!collapsed && (
                    <div className="space-y-0.5 pl-2">
                      {colRequests.map((req) => {
                        const key = reqKey(req);
                        const active = activeTabKey === key;
                        return (
                          <div
                            key={key}
                            onClick={() => selectRequest(req)}
                            className={cn(
                              'group flex items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-xs cursor-pointer transition-all',
                              active
                                ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] font-medium ring-1 ring-indigo-500/20'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]/70 hover:text-[var(--text-primary)]',
                            )}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={cn(
                                  'w-11 shrink-0 rounded-md border px-1 py-0.5 text-center font-mono text-[9px] font-bold tracking-tight',
                                  getMethodColor(req.method, req.protocol),
                                )}
                              >
                                {req.protocol === 'http' ? req.method : req.protocol.toUpperCase()}
                              </span>
                              <span
                                className={cn(
                                  'truncate text-[11.5px]',
                                  req.meta?.status === 'deprecated' && 'line-through opacity-60',
                                )}
                              >
                                {req.name}
                              </span>
                            </div>
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeleteTarget({
                                  kind: 'request',
                                  title: req.name,
                                  subtitle: `${req.collection}/${req.id}.yaml`,
                                  req,
                                });
                              }}
                              className="opacity-0 group-hover:opacity-100 rounded p-0.5 text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
                              title="Delete request"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Right Workbench */}
        <main className="flex flex-1 flex-col min-w-0 bg-[var(--bg-canvas)]">
          {/* Open Request Tabs */}
          {openTabs.length > 0 && (
            <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 pt-1.5">
              {openTabs.map((key) => {
                const req = drafts[key] ?? workspace.requests.find((r) => reqKey(r) === key);
                if (!req) return null;
                const active = activeTabKey === key;
                return (
                  <div
                    key={key}
                    onClick={() => setActiveTabKey(key)}
                    className={cn(
                      'group flex items-center gap-2 rounded-t-lg border-x border-t px-3 py-1.5 text-xs cursor-pointer transition-colors max-w-[210px]',
                      active
                        ? 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium -mb-px pb-[7px]'
                        : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-muted)]/60 hover:text-[var(--text-primary)]',
                    )}
                  >
                    <span className="font-mono text-[9px] font-bold opacity-85">
                      {req.protocol === 'http' ? req.method : req.protocol.toUpperCase()}
                    </span>
                    <span className="truncate">{req.name}</span>
                    {dirtyMap[key] && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
                    <button
                      onClick={(e) => closeTab(key, e)}
                      className="rounded p-0.5 opacity-50 hover:bg-[var(--bg-muted)] hover:opacity-100 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {activeRequest ? (
            <div ref={workbenchRef} className="flex flex-1 flex-col min-h-0">
              <div style={{ height: `${splitPercent}%` }} className="min-h-[190px] overflow-hidden">
                <RequestPane
                  request={activeRequest}
                  activeEnv={activeEnv}
                  envVars={activeEnvVars}
                  sending={sending}
                  dirty={Boolean(activeTabKey && dirtyMap[activeTabKey])}
                  streamConnected={streamConnected}
                  streamMessages={streamMessages}
                  lastResponse={activeTabKey ? resultsByKey[activeTabKey] ?? null : null}
                  onChange={handleRequestChange}
                  onSend={() => void handleSend()}
                  onSave={() => void handleSave()}
                  onConnectStream={connectStream}
                  onDisconnectStream={disconnectStream}
                  onSendWsMessage={sendWsMessage}
                  onNotify={notify}
                />
              </div>

              {/* Resizable Divider */}
              <div
                onMouseDown={() => {
                  draggingSplit.current = true;
                }}
                className="group relative h-1.5 shrink-0 cursor-row-resize border-y border-[var(--border-subtle)] bg-[var(--bg-subtle)] hover:bg-indigo-500/25 transition-colors flex items-center justify-center"
                title="Drag to resize request/response split"
              >
                <span className="h-0.5 w-10 rounded-full bg-[var(--border-strong)] group-hover:bg-[var(--accent)] transition-colors" />
              </div>

              <div className="flex-1 min-h-[160px] overflow-hidden">
                <ResponsePane
                  result={activeTabKey ? resultsByKey[activeTabKey] ?? null : null}
                  history={history}
                  onRefreshHistory={refreshHistory}
                />
              </div>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center p-8 bg-[var(--bg-surface)]">
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4">
                <Terminal className="h-6 w-6 text-[var(--accent)]" />
              </div>
              <div className="text-sm font-semibold">No endpoint selected</div>
              <p className="text-xs text-[var(--text-muted)] max-w-sm leading-relaxed">
                Pick an endpoint from the sidebar, press{' '}
                <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-muted)] px-1.5 py-0.5 font-mono text-[10px]">
                  ⌘K
                </kbd>
                , or create a new request.
              </p>
              <Button
                variant="primary"
                onClick={() => setNewRequestCol(workspace.collections[0]?.id || 'core')}
              >
                <Plus className="h-3.5 w-3.5" /> New Request
              </Button>
            </div>
          )}
        </main>
      </div>

      {/* Modals & Command Palette */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        requests={workspace.requests}
        environments={workspace.environments.map((e) => e.name)}
        activeEnv={activeEnv}
        onSelectRequest={selectRequest}
        onSelectEnv={(env) => {
          setActiveEnv(env);
          notify(`Switched environment to "${env}"`, 'info');
        }}
        onNewRequest={() => setNewRequestCol(workspace.collections[0]?.id || 'core')}
        onOpenImportExport={() => setImportModalOpen(true)}
        onToggleTheme={() => setDarkMode((v) => !v)}
        darkMode={darkMode}
      />

      <NewCollectionModal
        open={newCollectionOpen}
        onClose={() => setNewCollectionOpen(false)}
        onCreated={async (col) => {
          await refreshWorkspace();
          notify(`Created collection "${col.name}"`, 'success');
        }}
      />

      <NewRequestModal
        open={newRequestCol !== null}
        onClose={() => setNewRequestCol(null)}
        collections={workspace.collections}
        defaultCollection={newRequestCol ?? workspace.collections[0]?.id ?? 'core'}
        onCreated={async (created) => {
          await refreshWorkspace();
          selectRequest(created);
          notify(`Created "${created.name}"`, 'success');
        }}
      />

      <ConfirmDeleteModal
        target={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (deleteTarget?.kind === 'request' && deleteTarget.req) {
            const r = deleteTarget.req;
            await api.deleteRequest(r.collection, r.id);
            const key = reqKey(r);
            setOpenTabs((prev) => prev.filter((k) => k !== key));
            if (activeTabKey === key) setActiveTabKey(null);
            await refreshWorkspace();
            notify(`Deleted "${r.name}"`, 'info');
          }
        }}
      />

      <EnvironmentModal
        open={envModalOpen}
        onClose={() => setEnvModalOpen(false)}
        environments={workspace.environments}
        activeEnv={activeEnv}
        onSaved={async () => {
          await refreshWorkspace();
          notify('Environment variables saved', 'success');
        }}
      />

      <ImportExportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        activeCollection={activeRequest?.collection ?? workspace.collections[0]?.id ?? 'core'}
        activeEnv={activeEnv}
        onImported={async (created) => {
          await refreshWorkspace();
          if (created) selectRequest(created);
          notify('Import completed', 'success');
        }}
      />

      <CollectionSettingsModal
        open={Boolean(editingCollection)}
        onClose={() => setEditingCollection(null)}
        collection={editingCollection}
        requests={workspace.requests}
        onSaved={async () => {
          await refreshWorkspace();
          notify('Collection settings saved', 'success');
        }}
      />

      <OnlineShareModal
        open={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        onStatusChanged={refreshWorkspace}
        onNotify={notify}
      />

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
}
