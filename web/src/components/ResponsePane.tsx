import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  GitCompare,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { cn, formatBytes, getStatusColor } from '../lib/utils';
import type { ExecutionResult, ResponseDiffResult } from '../types';
import { JsonViewer } from './JsonViewer';
import { Button, CustomSelect } from './ui';

export function ResponsePane({
  result,
  history,
  onRefreshHistory,
}: {
  result: ExecutionResult | null;
  history: ExecutionResult[];
  onRefreshHistory: () => Promise<void>;
}) {
  const [tab, setTab] = useState<'pretty' | 'raw' | 'headers' | 'cookies' | 'assertions' | 'diff'>(
    'pretty',
  );
  const [leftId, setLeftId] = useState<string>('');
  const [rightId, setRightId] = useState<string>('');
  const [diff, setDiff] = useState<ResponseDiffResult | null>(null);

  useEffect(() => {
    if (history.length >= 2 && (!leftId || !rightId)) {
      setRightId(history[0].id);
      setLeftId(history[1].id);
    }
  }, [history, leftId, rightId]);

  const handleComputeDiff = async () => {
    if (!leftId || !rightId) return;
    const res = await api.diffRuns(leftId, rightId);
    setDiff(res);
  };

  if (!result && tab !== 'diff') {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-[var(--bg-surface)] p-6 text-center">
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5 mb-3 shadow-2xs">
          <Clock className="h-5 w-5 text-[var(--text-muted)]" />
        </div>
        <div className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
          Ready to execute
        </div>
        <p className="mt-1.5 max-w-xs text-xs text-[var(--text-muted)] leading-relaxed">
          Press{' '}
          <kbd className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-muted)] px-1.5 py-0.5 font-mono text-[10px]">
            Cmd/Ctrl + Enter
          </kbd>{' '}
          to send this request, or inspect previous runs in History & Diff.
        </p>
        {history.length > 0 && (
          <Button variant="secondary" size="xs" className="mt-4" onClick={() => setTab('diff')}>
            <GitCompare className="h-3 w-3" /> Open History & Diff ({history.length})
          </Button>
        )}
      </div>
    );
  }

  const passedCount = result?.assertions.filter((a) => a.passed).length ?? 0;
  const totalCount = result?.assertions.length ?? 0;

  return (
    <div className="flex h-full flex-col bg-[var(--bg-surface)]">
      {/* Status Metrics Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {result ? (
            <>
              <span
                className={cn(
                  'inline-flex items-center rounded-lg border px-2 py-0.5 font-mono text-xs font-semibold tabular-nums',
                  getStatusColor(result.response.status),
                )}
              >
                {result.response.status} {result.response.statusText}
              </span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                {result.response.durationMs} ms
              </span>
              <span className="text-[var(--border-strong)]">·</span>
              <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                {formatBytes(result.response.bodySizeBytes)}
              </span>
              <span className="text-[var(--border-strong)]">·</span>
              <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                env:{result.environment}
              </span>
              {result.refreshedAuth && (
                <span className="inline-flex items-center gap-1 rounded-md border border-cyan-500/25 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-medium text-cyan-700 dark:text-cyan-300">
                  <RefreshCw className="h-2.5 w-2.5" /> 401 Refreshed
                </span>
              )}
              {totalCount > 0 && (
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium tabular-nums',
                    passedCount === totalCount
                      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300',
                  )}
                >
                  {passedCount}/{totalCount} Assertions
                </span>
              )}
            </>
          ) : (
            <span className="text-xs font-semibold text-[var(--text-secondary)]">
              Response History & Diff
            </span>
          )}
        </div>
      </div>

      {/* Response Tabs */}
      <div className="flex items-center gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 pt-1">
        {[
          { id: 'pretty', label: 'Pretty' },
          { id: 'raw', label: 'Raw' },
          {
            id: 'headers',
            label: 'Headers',
            count: result ? Object.keys(result.response.headers).length : 0,
          },
          { id: 'cookies', label: 'Cookies', count: result?.response.cookies.length ?? 0 },
          {
            id: 'assertions',
            label: 'Tests & Vars',
            count: (result?.assertions.length ?? 0) + (result?.extracted.length ?? 0),
          },
          { id: 'diff', label: 'History & Diff', count: history.length },
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id as typeof tab)}
            className={cn(
              'flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
              tab === item.id
                ? 'border-[var(--accent)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]',
            )}
          >
            <span>{item.label}</span>
            {item.count !== undefined && item.count > 0 && (
              <span className="rounded-full bg-[var(--bg-muted)] px-1.5 py-0.2 font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
                {item.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-hidden bg-[var(--bg-code)]">
        {result && result.error && tab === 'pretty' && (
          <div className="m-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-300 font-mono">
            {result.error}
          </div>
        )}

        {result && tab === 'pretty' && !result.error && (
          <JsonViewer text={result.response.body} isJson={result.response.isJson} />
        )}

        {result && tab === 'raw' && (
          <pre className="h-full overflow-auto p-4 font-mono text-[12px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words">
            {result.response.body}
          </pre>
        )}

        {result && tab === 'headers' && (
          <div className="h-full overflow-auto p-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
              {Object.entries(result.response.headers).map(([k, v]) => (
                <div
                  key={k}
                  className="grid grid-cols-[200px_1fr] gap-3 px-3.5 py-2 text-xs font-mono"
                >
                  <span className="font-medium text-[var(--text-secondary)] truncate">{k}</span>
                  <span className="text-[var(--text-primary)] break-all">{v}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {result && tab === 'cookies' && (
          <div className="h-full overflow-auto p-4">
            {result.response.cookies.length === 0 ? (
              <div className="text-xs text-[var(--text-muted)] py-8 text-center">
                No cookies returned in Set-Cookie headers.
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
                {result.response.cookies.map((c, i) => (
                  <div
                    key={i}
                    className="grid grid-cols-[160px_1fr_auto] gap-2 px-3.5 py-2 text-xs font-mono"
                  >
                    <span className="font-semibold">{c.name}</span>
                    <span className="break-all text-[var(--text-secondary)]">{c.value}</span>
                    <span className="text-[10px] text-[var(--text-muted)]">
                      {c.httpOnly ? 'HttpOnly ' : ''}
                      {c.secure ? 'Secure' : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {result && tab === 'assertions' && (
          <div className="h-full overflow-auto p-4 space-y-4">
            <div className="space-y-2">
              <div className="text-xs font-semibold">Assertions</div>
              {result.assertions.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)]">No assertions configured.</div>
              ) : (
                result.assertions.map((a, i) => (
                  <div
                    key={i}
                    className={cn(
                      'flex items-center gap-2 rounded-xl border px-3 py-2 text-xs',
                      a.passed
                        ? 'border-emerald-500/25 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
                    )}
                  >
                    {a.passed ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{a.message}</span>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold">Extracted Chained Variables</div>
              {result.extracted.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)]">No variables extracted.</div>
              ) : (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
                  {result.extracted.map((ex, i) => (
                    <div
                      key={i}
                      className="flex items-center justify-between px-3.5 py-2 font-mono text-xs"
                    >
                      <span className="text-indigo-600 dark:text-indigo-300">{`{{${ex.var}}}`}</span>
                      <span className="truncate max-w-md text-[var(--text-secondary)]">
                        {ex.value}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'diff' && (
          <div className="h-full overflow-auto p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <CustomSelect
                value={leftId}
                onChange={setLeftId}
                placeholder="Baseline Run (Left)..."
                className="flex-1 min-w-[200px]"
                options={history.map((h) => ({
                  value: h.id,
                  label: `[${h.environment}] ${h.requestName} · ${h.response.status} (${new Date(h.timestamp).toLocaleTimeString()})`,
                }))}
              />
              <span className="text-xs font-medium text-[var(--text-muted)]">vs</span>
              <CustomSelect
                value={rightId}
                onChange={setRightId}
                placeholder="Comparison Run (Right)..."
                className="flex-1 min-w-[200px]"
                options={history.map((h) => ({
                  value: h.id,
                  label: `[${h.environment}] ${h.requestName} · ${h.response.status} (${new Date(h.timestamp).toLocaleTimeString()})`,
                }))}
              />
              <Button
                variant="primary"
                size="sm"
                onClick={handleComputeDiff}
                disabled={!leftId || !rightId}
              >
                <GitCompare className="h-3.5 w-3.5" /> Compare
              </Button>
              <Button variant="secondary" size="sm" onClick={onRefreshHistory}>
                Refresh
              </Button>
            </div>

            {diff && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-mono tabular-nums">
                  <span>
                    Status: <strong>{diff.leftStatus}</strong> → <strong>{diff.rightStatus}</strong>
                  </span>
                  <span className="text-[var(--border-strong)]">·</span>
                  <span>
                    Latency delta:{' '}
                    <strong>
                      {diff.durationDeltaMs >= 0 ? '+' : ''}
                      {diff.durationDeltaMs}ms
                    </strong>
                  </span>
                  <span className="text-[var(--border-strong)]">·</span>
                  <span>{diff.jsonDiffs.length} JSON path changes</span>
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-auto max-h-[420px] font-mono text-[11px]">
                  {diff.lineDiff.map((line, i) => (
                    <div
                      key={i}
                      className={cn(
                        'px-3.5 py-0.5 whitespace-pre-wrap break-all leading-relaxed',
                        line.type === 'added' &&
                          'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
                        line.type === 'removed' &&
                          'bg-rose-500/12 text-rose-700 dark:text-rose-300',
                        line.type === 'equal' && 'text-[var(--text-secondary)]',
                      )}
                    >
                      <span className="inline-block w-5 select-none opacity-60">
                        {line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' '}
                      </span>
                      {line.text}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
