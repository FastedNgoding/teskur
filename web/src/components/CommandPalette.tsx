import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command, CornerDownLeft, Globe, Moon, Plus, Search, Sun, Upload } from 'lucide-react';
import { cn, getMethodColor } from '../lib/utils';
import type { RequestSpec } from '../types';

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  icon: React.ReactNode;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  requests,
  environments,
  activeEnv,
  onSelectRequest,
  onSelectEnv,
  onNewRequest,
  onOpenImportExport,
  onToggleTheme,
  darkMode,
}: {
  open: boolean;
  onClose: () => void;
  requests: RequestSpec[];
  environments: string[];
  activeEnv: string;
  onSelectRequest: (req: RequestSpec) => void;
  onSelectEnv: (env: string) => void;
  onNewRequest: () => void;
  onOpenImportExport: () => void;
  onToggleTheme: () => void;
  darkMode: boolean;
}) {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteAction[] = [];

    for (const req of requests) {
      const hay = `${req.name} ${req.method} ${req.url} ${req.collection}`.toLowerCase();
      if (!q || hay.includes(q)) {
        list.push({
          id: `req:${req.collection}/${req.id}`,
          label: req.name,
          hint: `${req.collection} · ${req.url}`,
          icon: (
            <span
              className={cn(
                'rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                getMethodColor(req.method, req.protocol),
              )}
            >
              {req.protocol === 'http' ? req.method : req.protocol.toUpperCase()}
            </span>
          ),
          run: () => {
            onSelectRequest(req);
            onClose();
          },
        });
      }
    }

    for (const env of environments) {
      if (!q || `env ${env}`.includes(q)) {
        list.push({
          id: `env:${env}`,
          label: `Switch environment → ${env}`,
          hint: env === activeEnv ? 'Active' : 'Environment',
          icon: <Globe className="h-3.5 w-3.5 text-indigo-500" />,
          run: () => {
            onSelectEnv(env);
            onClose();
          },
        });
      }
    }

    const commands: PaletteAction[] = [
      {
        id: 'cmd:new-request',
        label: 'Create new request',
        hint: 'Add endpoint to active collection',
        icon: <Plus className="h-3.5 w-3.5 text-emerald-500" />,
        run: () => {
          onNewRequest();
          onClose();
        },
      },
      {
        id: 'cmd:import-export',
        label: 'Import / Export (Postman v2.1, OpenAPI, cURL)',
        hint: 'Two-way interoperability',
        icon: <Upload className="h-3.5 w-3.5 text-blue-500" />,
        run: () => {
          onOpenImportExport();
          onClose();
        },
      },
      {
        id: 'cmd:theme',
        label: darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode',
        hint: 'Theme',
        icon: darkMode ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />,
        run: () => {
          onToggleTheme();
          onClose();
        },
      },
    ];

    for (const c of commands) {
      if (!q || c.label.toLowerCase().includes(q)) {
        list.push(c);
      }
    }

    return list.slice(0, 14);
  }, [
    query,
    requests,
    environments,
    activeEnv,
    darkMode,
    onSelectRequest,
    onSelectEnv,
    onNewRequest,
    onOpenImportExport,
    onToggleTheme,
    onClose,
  ]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(entries.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && entries[selectedIndex]) {
      e.preventDefault();
      entries[selectedIndex].run();
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/45 dark:bg-black/65 pt-[14vh] p-4 backdrop-blur-[3px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{ boxShadow: 'var(--shadow-popover)' }}
        className="w-full max-w-xl rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] overflow-hidden"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Jump to request, environment, or command..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <kbd className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>
        <div className="max-h-80 overflow-y-auto p-1.5">
          {entries.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-muted)]">
              No matching requests or actions
            </div>
          ) : (
            entries.map((entry, idx) => (
              <button
                key={entry.id}
                onClick={entry.run}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={cn(
                  'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors cursor-pointer',
                  idx === selectedIndex
                    ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]',
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {entry.icon}
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-[var(--text-primary)]">
                      {entry.label}
                    </div>
                    {entry.hint && (
                      <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                        {entry.hint}
                      </div>
                    )}
                  </div>
                </div>
                {idx === selectedIndex && (
                  <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                )}
              </button>
            ))
          )}
        </div>
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-muted)]/50 px-3 py-1.5 text-[10px] text-[var(--text-muted)]">
          <span className="flex items-center gap-1">
            <Command className="h-3 w-3" /> K to toggle palette
          </span>
          <span>↑↓ navigate · ↵ select</span>
        </div>
      </div>
    </div>
  );
}
