import React, { useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  Play,
  Plus,
  Radio,
  Save,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api } from '../lib/api';
import { cn, getMethodTextColor } from '../lib/utils';
import type {
  AssertionRule,
  AuthConfig,
  BodyConfig,
  EndpointStatus,
  ExecutionResult,
  ExtractRule,
  HttpMethod,
  Protocol,
  RequestSpec,
} from '../types';
import { KeyValueEditor } from './KeyValueEditor';
import { Button, Checkbox, CustomSelect, Input } from './ui';

export interface StreamEventItem {
  id: string;
  direction: 'in' | 'out' | 'system';
  payload: string;
  at: string;
}

function resolveUrlPreview(rawUrl: string, vars: Record<string, string>): string | null {
  if (!rawUrl.includes('{{')) return null;
  return rawUrl.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (match, name: string) => {
    const key = name.trim();
    return vars[key] !== undefined && vars[key] !== '' ? vars[key] : match;
  });
}

export function RequestPane({
  request,
  activeEnv,
  envVars,
  sending,
  dirty,
  streamConnected,
  streamMessages,
  lastResponse,
  onChange,
  onSend,
  onSave,
  onConnectStream,
  onDisconnectStream,
  onSendWsMessage,
  onNotify,
}: {
  request: RequestSpec;
  activeEnv: string;
  envVars: Record<string, string>;
  sending: boolean;
  dirty: boolean;
  streamConnected: boolean;
  streamMessages: StreamEventItem[];
  lastResponse: ExecutionResult | null;
  onChange: (next: RequestSpec) => void;
  onSend: () => void;
  onSave: () => void;
  onConnectStream: () => void;
  onDisconnectStream: () => void;
  onSendWsMessage: (payload: string) => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [tab, setTab] = useState<'params' | 'headers' | 'auth' | 'body' | 'tests' | 'meta'>(
    request.protocol === 'http' ? 'params' : 'body',
  );
  const [copiedCurl, setCopiedCurl] = useState(false);
  const [wsInput, setWsInput] = useState('{"type":"ping"}');
  const [gqlSchema, setGqlSchema] = useState<string | null>(null);
  const [introspecting, setIntrospecting] = useState(false);

  const auth: AuthConfig = request.auth ?? { type: 'inherit' };
  const body: BodyConfig = request.body ?? { type: 'none' };

  const urlPreview = useMemo(() => resolveUrlPreview(request.url, envVars), [request.url, envVars]);

  const handleCopyCurl = async () => {
    const { curl } = await api.exportCurl(request, activeEnv, false);
    await navigator.clipboard.writeText(curl);
    setCopiedCurl(true);
    onNotify('Copied cURL command to clipboard', 'info');
    setTimeout(() => setCopiedCurl(false), 1500);
  };

  const handleIntrospect = async () => {
    setIntrospecting(true);
    try {
      const headers: Record<string, string> = {};
      for (const h of request.headers ?? []) {
        if (h.enabled && h.key) headers[h.key] = h.value;
      }
      const schema = await api.introspectGraphQL(request.url, headers, activeEnv);
      setGqlSchema(JSON.stringify(schema, null, 2));
    } catch (err) {
      setGqlSchema(`Introspection error: ${(err as Error).message}`);
    } finally {
      setIntrospecting(false);
    }
  };

  const addCurrentAsExample = () => {
    if (!lastResponse) return;
    const examples = request.examples ?? [];
    const nextId = `ex-${lastResponse.response.status}-${examples.length + 1}`;
    onChange({
      ...request,
      examples: [
        ...examples,
        {
          id: nextId,
          name: `${lastResponse.response.status} ${lastResponse.response.statusText || 'Response'}`,
          status: lastResponse.response.status,
          statusText: lastResponse.response.statusText,
          headers: lastResponse.response.headers,
          body: lastResponse.response.body,
        },
      ],
    });
    onNotify(`Saved ${lastResponse.response.status} example for teskur mock`, 'success');
  };

  const isStreaming = request.protocol === 'websocket' || request.protocol === 'sse';

  return (
    <div className="flex h-full flex-col bg-[var(--bg-surface)]">
      {/* Request Header + Unified Command URL Bar */}
      <div className="border-b border-[var(--border-subtle)] px-4 py-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <input
              value={request.name}
              onChange={(e) => onChange({ ...request, name: e.target.value })}
              className="bg-transparent text-[14px] font-semibold tracking-tight text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/25 rounded-md px-1.5 py-0.5 -ml-1.5 min-w-0 flex-1 max-w-md hover:bg-[var(--bg-subtle)]"
              placeholder="Request Name"
            />
            {dirty && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400"
                title="Unsaved changes (Cmd/Ctrl+S)"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                Modified
              </span>
            )}
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-[10px] font-medium capitalize border',
                (request.meta?.status ?? 'ready') === 'ready' &&
                  'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                request.meta?.status === 'wip' &&
                  'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                request.meta?.status === 'deprecated' &&
                  'border-slate-500/25 bg-slate-500/10 text-slate-500 line-through',
              )}
            >
              {request.meta?.status ?? 'ready'}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="xs" onClick={handleCopyCurl} title="Copy as cURL">
              {copiedCurl ? (
                <Check className="h-3 w-3 text-emerald-500" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
              Copy cURL
            </Button>
            <Button
              variant={dirty ? 'secondary' : 'ghost'}
              size="sm"
              onClick={onSave}
              title="Save (Cmd/Ctrl+S)"
            >
              <Save className="h-3.5 w-3.5" />
              Save
              <kbd className="hidden sm:inline-block rounded bg-[var(--bg-muted)] px-1 font-mono text-[9px] text-[var(--text-muted)]">
                ⌘S
              </kbd>
            </Button>
          </div>
        </div>

        {/* Unified Studio URL Bar */}
        <div className="flex items-center gap-2">
          <div className="flex flex-1 items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-1 shadow-2xs focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-indigo-500/20 transition-all">
            <CustomSelect
              value={request.protocol}
              onChange={(p) => {
                onChange({
                  ...request,
                  protocol: p as Protocol,
                  method: p === 'graphql' ? 'POST' : request.method,
                });
                if (p !== 'http') setTab('body');
              }}
              options={[
                { value: 'http', label: 'HTTP' },
                { value: 'graphql', label: 'GQL', colorClass: 'text-violet-600 dark:text-violet-400' },
                { value: 'websocket', label: 'WS', colorClass: 'text-cyan-600 dark:text-cyan-400' },
                { value: 'sse', label: 'SSE', colorClass: 'text-teal-600 dark:text-teal-400' },
              ]}
              className="w-22 shrink-0 [&_button]:border-none [&_button]:bg-transparent [&_button]:font-mono [&_button]:font-semibold [&_button]:h-7"
            />

            <span className="h-4 w-px bg-[var(--border-subtle)] mx-0.5" />

            {request.protocol === 'http' && (
              <>
                <CustomSelect
                  value={request.method}
                  onChange={(m) => onChange({ ...request, method: m as HttpMethod })}
                  options={(
                    ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as HttpMethod[]
                  ).map((m) => ({
                    value: m,
                    label: m,
                    colorClass: `font-mono font-bold ${getMethodTextColor(m)}`,
                  }))}
                  className="w-24 shrink-0 [&_button]:border-none [&_button]:bg-transparent [&_button]:h-7"
                />
                <span className="h-4 w-px bg-[var(--border-subtle)] mx-0.5" />
              </>
            )}

            <input
              value={request.url}
              onChange={(e) => onChange({ ...request, url: e.target.value })}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  isStreaming ? onConnectStream() : onSend();
                }
              }}
              placeholder="{{BASE_URL}}/api/v1/resource"
              className="h-7 flex-1 bg-transparent px-2.5 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none min-w-0"
            />
          </div>

          {isStreaming ? (
            streamConnected ? (
              <Button variant="danger" size="md" onClick={onDisconnectStream} className="h-9 px-4">
                <WifiOff className="h-3.5 w-3.5" />
                Disconnect
              </Button>
            ) : (
              <Button variant="primary" size="md" onClick={onConnectStream} className="h-9 px-4">
                <Wifi className="h-3.5 w-3.5" />
                Connect
              </Button>
            )
          ) : (
            <Button
              variant="primary"
              size="md"
              onClick={onSend}
              disabled={sending}
              title="Send Request (Cmd/Ctrl+Enter)"
              className="h-9 px-4 rounded-xl"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              {sending ? 'Sending...' : 'Send'}
            </Button>
          )}
        </div>

        {urlPreview && (
          <div className="flex items-center gap-1.5 px-1 text-[11px] font-mono text-[var(--text-muted)] truncate">
            <span className="rounded bg-[var(--bg-muted)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              {activeEnv}
            </span>
            <span className="truncate">{urlPreview}</span>
          </div>
        )}
      </div>

      {/* Request Sub-tabs */}
      <div className="flex items-center gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 pt-1">
        {[
          { id: 'params', label: `Params`, count: request.params?.filter((p) => p.enabled).length ?? 0 },
          { id: 'headers', label: `Headers`, count: request.headers?.filter((h) => h.enabled).length ?? 0 },
          { id: 'auth', label: `Auth`, badge: auth.type !== 'inherit' ? auth.type : undefined },
          {
            id: 'body',
            label:
              request.protocol === 'graphql'
                ? 'Query & Variables'
                : isStreaming
                  ? 'Live Stream'
                  : 'Body',
            badge: request.protocol === 'http' && body.type !== 'none' ? body.type : undefined,
          },
          {
            id: 'tests',
            label: 'Tests & Extract',
            count: (request.assertions?.length ?? 0) + (request.extract?.length ?? 0),
          },
          {
            id: 'meta',
            label: 'Notes & Examples',
            count: request.examples?.length ?? 0,
          },
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => setTab(item.id as typeof tab)}
            className={cn(
              'flex items-center gap-1.5 border-b-2 px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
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
            {item.badge && (
              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.2 font-mono text-[10px] text-indigo-600 dark:text-indigo-300">
                {item.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-4">
        {tab === 'params' && (
          <KeyValueEditor
            items={request.params ?? []}
            onChange={(params) => onChange({ ...request, params })}
            keyPlaceholder="Query param"
          />
        )}

        {tab === 'headers' && (
          <KeyValueEditor
            items={request.headers ?? []}
            onChange={(headers) => onChange({ ...request, headers })}
            keyPlaceholder="Header name"
          />
        )}

        {tab === 'auth' && (
          <div className="max-w-lg space-y-3.5">
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Authentication Strategy
              </label>
              <CustomSelect
                className="w-full"
                value={auth.type}
                onChange={(t) => {
                  if (t === 'inherit') onChange({ ...request, auth: { type: 'inherit' } });
                  else if (t === 'none') onChange({ ...request, auth: { type: 'none' } });
                  else if (t === 'bearer')
                    onChange({ ...request, auth: { type: 'bearer', token: '{{API_TOKEN}}' } });
                  else if (t === 'basic')
                    onChange({ ...request, auth: { type: 'basic', username: '', password: '' } });
                  else if (t === 'apikey')
                    onChange({
                      ...request,
                      auth: { type: 'apikey', key: 'X-API-Key', value: '{{API_KEY}}', in: 'header' },
                    });
                  else if (t === 'oauth2')
                    onChange({
                      ...request,
                      auth: {
                        type: 'oauth2',
                        grantType: 'client_credentials',
                        tokenUrl: '{{BASE_URL}}/oauth/token',
                        clientId: '{{CLIENT_ID}}',
                        clientSecret: '{{CLIENT_SECRET}}',
                        accessTokenVar: 'ACCESS_TOKEN',
                      },
                    });
                }}
                options={[
                  { value: 'inherit', label: 'Inherit from Collection / Workspace' },
                  { value: 'none', label: 'No Auth' },
                  { value: 'bearer', label: 'Bearer Token' },
                  { value: 'basic', label: 'Basic Auth' },
                  { value: 'apikey', label: 'API Key' },
                  { value: 'oauth2', label: 'OAuth 2.0' },
                ]}
              />
            </div>

            {auth.type === 'bearer' && (
              <div>
                <label className="block text-[11px] text-[var(--text-muted)] mb-1">Token</label>
                <Input
                  value={auth.token}
                  onChange={(e) => onChange({ ...request, auth: { ...auth, token: e.target.value } })}
                  placeholder="{{API_TOKEN}}"
                  className="font-mono h-8"
                />
              </div>
            )}

            {auth.type === 'basic' && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Username</label>
                  <Input
                    value={auth.username}
                    onChange={(e) =>
                      onChange({ ...request, auth: { ...auth, username: e.target.value } })
                    }
                    className="font-mono h-8"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[var(--text-muted)] mb-1">Password</label>
                  <Input
                    type="password"
                    value={auth.password}
                    onChange={(e) =>
                      onChange({ ...request, auth: { ...auth, password: e.target.value } })
                    }
                    className="font-mono h-8"
                  />
                </div>
              </div>
            )}

            {auth.type === 'apikey' && (
              <div className="grid grid-cols-3 gap-2">
                <Input
                  value={auth.key}
                  onChange={(e) => onChange({ ...request, auth: { ...auth, key: e.target.value } })}
                  placeholder="X-API-Key"
                  className="font-mono h-8"
                />
                <Input
                  value={auth.value}
                  onChange={(e) => onChange({ ...request, auth: { ...auth, value: e.target.value } })}
                  placeholder="{{API_KEY}}"
                  className="font-mono h-8"
                />
                <CustomSelect
                  value={auth.in}
                  onChange={(val) =>
                    onChange({ ...request, auth: { ...auth, in: val as 'header' | 'query' } })
                  }
                  options={[
                    { value: 'header', label: 'Header' },
                    { value: 'query', label: 'Query Param' },
                  ]}
                  className="w-full"
                />
              </div>
            )}

            {auth.type === 'oauth2' && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <CustomSelect
                    value={auth.grantType}
                    onChange={(val) =>
                      onChange({
                        ...request,
                        auth: {
                          ...auth,
                          grantType: val as 'client_credentials' | 'password' | 'refresh_token',
                        },
                      })
                    }
                    options={[
                      { value: 'client_credentials', label: 'Client Credentials' },
                      { value: 'password', label: 'Password' },
                      { value: 'refresh_token', label: 'Refresh Token' },
                    ]}
                    className="w-full"
                  />
                  <Input
                    value={auth.accessTokenVar ?? 'ACCESS_TOKEN'}
                    onChange={(e) =>
                      onChange({ ...request, auth: { ...auth, accessTokenVar: e.target.value } })
                    }
                    placeholder="Token Variable"
                    className="font-mono h-8"
                  />
                </div>
                <Input
                  value={auth.tokenUrl}
                  onChange={(e) =>
                    onChange({ ...request, auth: { ...auth, tokenUrl: e.target.value } })
                  }
                  placeholder="https://auth.example.com/oauth/token"
                  className="font-mono h-8"
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <Input
                    value={auth.clientId}
                    onChange={(e) =>
                      onChange({ ...request, auth: { ...auth, clientId: e.target.value } })
                    }
                    placeholder="Client ID"
                    className="font-mono h-8"
                  />
                  <Input
                    type="password"
                    value={auth.clientSecret ?? ''}
                    onChange={(e) =>
                      onChange({ ...request, auth: { ...auth, clientSecret: e.target.value } })
                    }
                    placeholder="Client Secret"
                    className="font-mono h-8"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'body' && request.protocol === 'http' && (
          <div className="space-y-3 h-full flex flex-col">
            <div className="flex items-center gap-1.5">
              {(['none', 'json', 'formdata', 'urlencoded', 'raw'] as const).map((bType) => (
                <button
                  key={bType}
                  onClick={() => {
                    if (bType === 'none') onChange({ ...request, body: { type: 'none' } });
                    else if (bType === 'json')
                      onChange({ ...request, body: { type: 'json', raw: '{\n  \n}' } });
                    else if (bType === 'raw')
                      onChange({
                        ...request,
                        body: { type: 'raw', contentType: 'text/plain', raw: '' },
                      });
                    else if (bType === 'urlencoded')
                      onChange({ ...request, body: { type: 'urlencoded', items: [] } });
                    else onChange({ ...request, body: { type: 'formdata', items: [] } });
                  }}
                  className={cn(
                    'rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors',
                    body.type === bType
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-indigo-600 dark:text-indigo-300'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]',
                  )}
                >
                  {bType === 'formdata' ? 'multipart/form-data' : bType}
                </button>
              ))}
            </div>

            {body.type === 'none' && (
              <div className="flex-1 flex items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 text-xs text-[var(--text-muted)] py-8">
                This request does not include a payload body.
              </div>
            )}

            {(body.type === 'json' || body.type === 'raw') && (
              <textarea
                value={body.raw}
                onChange={(e) =>
                  onChange({
                    ...request,
                    body: { ...body, raw: e.target.value },
                  })
                }
                spellCheck={false}
                className="flex-1 min-h-[160px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                placeholder={body.type === 'json' ? '{\n  "key": "value"\n}' : 'Raw payload...'}
              />
            )}

            {body.type === 'urlencoded' && (
              <KeyValueEditor
                items={body.items}
                onChange={(items) => onChange({ ...request, body: { type: 'urlencoded', items } })}
              />
            )}

            {body.type === 'formdata' && (
              <KeyValueEditor
                items={body.items}
                onChange={(items) => onChange({ ...request, body: { type: 'formdata', items } })}
                allowFileType
              />
            )}
          </div>
        )}

        {tab === 'body' && request.protocol === 'graphql' && (
          <div className="space-y-3 h-full flex flex-col">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--text-secondary)]">
                GraphQL Query & Variables
              </span>
              <Button variant="secondary" size="xs" onClick={handleIntrospect} disabled={introspecting}>
                <Code2 className="h-3 w-3" />
                {introspecting ? 'Introspecting...' : 'Introspect Schema'}
              </Button>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 flex-1 min-h-[180px]">
              <textarea
                value={request.graphql?.query ?? ''}
                onChange={(e) =>
                  onChange({
                    ...request,
                    graphql: { ...request.graphql, query: e.target.value },
                  })
                }
                placeholder="query { viewer { id name } }"
                className="w-full h-full min-h-[160px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
              />
              <textarea
                value={request.graphql?.variables ?? ''}
                onChange={(e) =>
                  onChange({
                    ...request,
                    graphql: { query: request.graphql?.query ?? '', variables: e.target.value },
                  })
                }
                placeholder='{"id": "123"}'
                className="w-full h-full min-h-[160px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3 font-mono text-xs focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            {gqlSchema && (
              <pre className="max-h-40 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3 font-mono text-[11px]">
                {gqlSchema}
              </pre>
            )}
          </div>
        )}

        {tab === 'body' && isStreaming && (
          <div className="space-y-3 flex flex-col h-full">
            {request.protocol === 'websocket' && (
              <div className="flex items-center gap-2">
                <Input
                  value={wsInput}
                  onChange={(e) => setWsInput(e.target.value)}
                  placeholder='{"action":"subscribe"}'
                  className="font-mono flex-1 h-8"
                />
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!streamConnected}
                  onClick={() => onSendWsMessage(wsInput)}
                >
                  Send Frame
                </Button>
              </div>
            )}
            <div className="flex-1 min-h-[160px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3 overflow-y-auto space-y-1.5 font-mono text-[11px]">
              {streamMessages.length === 0 ? (
                <div className="flex items-center gap-1.5 text-[var(--text-muted)] py-6 justify-center">
                  <Radio className="h-3.5 w-3.5" />
                  Click Connect to start receiving live {request.protocol.toUpperCase()} events.
                </div>
              ) : (
                streamMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      'rounded-lg px-2.5 py-1.5 border',
                      msg.direction === 'in' &&
                        'border-emerald-500/25 bg-emerald-500/8 text-[var(--text-primary)]',
                      msg.direction === 'out' &&
                        'border-indigo-500/25 bg-indigo-500/8 text-indigo-600 dark:text-indigo-300',
                      msg.direction === 'system' &&
                        'border-[var(--border-subtle)] bg-[var(--bg-muted)] text-[var(--text-muted)]',
                    )}
                  >
                    <span className="mr-2 text-[10px] opacity-60 tabular-nums">
                      [{msg.direction.toUpperCase()} · {new Date(msg.at).toLocaleTimeString()}]
                    </span>
                    <span className="break-all">{msg.payload}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'tests' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Assertions */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Post-Response Assertions</span>
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    const next: AssertionRule[] = [
                      ...(request.assertions ?? []),
                      { type: 'status', op: 'eq', expected: 200 },
                    ];
                    onChange({ ...request, assertions: next });
                  }}
                >
                  <Plus className="h-3 w-3" /> Add Assertion
                </Button>
              </div>
              <div className="space-y-2">
                {(request.assertions ?? []).map((rule, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2"
                  >
                    <CustomSelect
                      compact
                      className="w-28 shrink-0"
                      value={rule.type}
                      onChange={(t) => {
                        const replacement: AssertionRule =
                          t === 'status'
                            ? { type: 'status', op: 'eq', expected: 200 }
                            : t === 'duration'
                              ? { type: 'duration', op: 'lt', expectedMs: 1000 }
                              : t === 'json'
                                ? { type: 'json', path: '$.ok', op: 'eq', expected: true }
                                : t === 'header'
                                  ? {
                                      type: 'header',
                                      name: 'content-type',
                                      op: 'contains',
                                      expected: 'json',
                                    }
                                  : t === 'body'
                                    ? { type: 'body', op: 'contains', expected: 'ok' }
                                    : { type: 'var', name: 'TOKEN', op: 'exists' };
                        onChange({
                          ...request,
                          assertions: request.assertions?.map((a, i) => (i === idx ? replacement : a)),
                        });
                      }}
                      options={[
                        { value: 'status', label: 'Status' },
                        { value: 'duration', label: 'Latency' },
                        { value: 'json', label: 'JSONPath' },
                        { value: 'header', label: 'Header' },
                        { value: 'body', label: 'Body' },
                        { value: 'var', label: 'Variable' },
                      ]}
                    />

                    {rule.type === 'status' && (
                      <Input
                        type="number"
                        value={String(rule.expected)}
                        onChange={(e) =>
                          onChange({
                            ...request,
                            assertions: request.assertions?.map((a, i) =>
                              i === idx ? { ...rule, expected: Number(e.target.value) || 200 } : a,
                            ),
                          })
                        }
                        className="font-mono h-6"
                      />
                    )}
                    {rule.type === 'duration' && (
                      <Input
                        type="number"
                        value={String(rule.expectedMs)}
                        onChange={(e) =>
                          onChange({
                            ...request,
                            assertions: request.assertions?.map((a, i) =>
                              i === idx
                                ? { ...rule, expectedMs: Number(e.target.value) || 1000 }
                                : a,
                            ),
                          })
                        }
                        placeholder="ms"
                        className="font-mono h-6"
                      />
                    )}
                    {rule.type === 'json' && (
                      <>
                        <Input
                          value={rule.path}
                          onChange={(e) =>
                            onChange({
                              ...request,
                              assertions: request.assertions?.map((a, i) =>
                                i === idx ? { ...rule, path: e.target.value } : a,
                              ),
                            })
                          }
                          placeholder="$.data.id"
                          className="font-mono h-6"
                        />
                        <Input
                          value={rule.expected !== undefined ? String(rule.expected) : ''}
                          onChange={(e) => {
                            let val: unknown = e.target.value;
                            if (val === 'true') val = true;
                            else if (val === 'false') val = false;
                            else if (!Number.isNaN(Number(val)) && e.target.value.trim() !== '')
                              val = Number(val);
                            onChange({
                              ...request,
                              assertions: request.assertions?.map((a, i) =>
                                i === idx ? { ...rule, expected: val } : a,
                              ),
                            });
                          }}
                          placeholder="Expected"
                          className="font-mono h-6"
                        />
                      </>
                    )}
                    {(rule.type === 'header' || rule.type === 'body' || rule.type === 'var') && (
                      <Input
                        value={
                          rule.type === 'body'
                            ? rule.expected
                            : rule.expected ?? (rule.type === 'header' ? rule.name : rule.name)
                        }
                        onChange={(e) => {
                          const updated =
                            rule.type === 'body'
                              ? { ...rule, expected: e.target.value }
                              : { ...rule, name: e.target.value };
                          onChange({
                            ...request,
                            assertions: request.assertions?.map((a, i) => (i === idx ? updated : a)),
                          });
                        }}
                        className="font-mono h-6"
                      />
                    )}

                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        onChange({
                          ...request,
                          assertions: request.assertions?.filter((_, i) => i !== idx),
                        })
                      }
                    >
                      <Trash2 className="h-3 w-3 text-rose-500" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            {/* Extract Variables */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Extract & Chain Variables (JSONPath)</span>
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    const next: ExtractRule[] = [
                      ...(request.extract ?? []),
                      { var: 'TOKEN', from: 'body', path: '$.access_token', persistToLocal: false },
                    ];
                    onChange({ ...request, extract: next });
                  }}
                >
                  <Plus className="h-3 w-3" /> Add Extractor
                </Button>
              </div>
              <div className="space-y-2">
                {(request.extract ?? []).map((ex, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-[1fr_1.4fr_auto_auto] items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2"
                  >
                    <Input
                      value={ex.var}
                      onChange={(e) =>
                        onChange({
                          ...request,
                          extract: request.extract?.map((item, i) =>
                            i === idx ? { ...item, var: e.target.value } : item,
                          ),
                        })
                      }
                      placeholder="TOKEN"
                      className="font-mono h-6"
                    />
                    <Input
                      value={ex.path}
                      onChange={(e) =>
                        onChange({
                          ...request,
                          extract: request.extract?.map((item, i) =>
                            i === idx ? { ...item, path: e.target.value } : item,
                          ),
                        })
                      }
                      placeholder="$.data.token"
                      className="font-mono h-6"
                    />
                    <Checkbox
                      checked={Boolean(ex.persistToLocal)}
                      onChange={(persistToLocal) =>
                        onChange({
                          ...request,
                          extract: request.extract?.map((item, i) =>
                            i === idx ? { ...item, persistToLocal } : item,
                          ),
                        })
                      }
                      label=".local"
                    />
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        onChange({
                          ...request,
                          extract: request.extract?.filter((_, i) => i !== idx),
                        })
                      }
                    >
                      <Trash2 className="h-3 w-3 text-rose-500" />
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === 'meta' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Endpoint Status
                </label>
                <CustomSelect
                  className="w-full"
                  value={request.meta?.status ?? 'ready'}
                  onChange={(val) =>
                    onChange({
                      ...request,
                      meta: {
                        status: val as EndpointStatus,
                        owners: request.meta?.owners ?? [],
                        tags: request.meta?.tags ?? [],
                        notes: request.meta?.notes,
                      },
                    })
                  }
                  options={[
                    { value: 'ready', label: 'Ready' },
                    { value: 'wip', label: 'WIP' },
                    { value: 'deprecated', label: 'Deprecated' },
                  ]}
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Owners (comma-separated)
                </label>
                <Input
                  value={(request.meta?.owners ?? []).join(', ')}
                  onChange={(e) =>
                    onChange({
                      ...request,
                      meta: {
                        status: request.meta?.status ?? 'ready',
                        owners: e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean),
                        tags: request.meta?.tags ?? [],
                        notes: request.meta?.notes,
                      },
                    })
                  }
                  placeholder="@alice, platform"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Tags (comma-separated)
                </label>
                <Input
                  value={(request.meta?.tags ?? []).join(', ')}
                  onChange={(e) =>
                    onChange({
                      ...request,
                      meta: {
                        status: request.meta?.status ?? 'ready',
                        owners: request.meta?.owners ?? [],
                        tags: e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean),
                        notes: request.meta?.notes,
                      },
                    })
                  }
                  placeholder="auth, public"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Inline Markdown Notes & Comments
              </label>
              <textarea
                rows={4}
                value={request.meta?.notes ?? ''}
                onChange={(e) =>
                  onChange({
                    ...request,
                    meta: {
                      status: request.meta?.status ?? 'ready',
                      owners: request.meta?.owners ?? [],
                      tags: request.meta?.tags ?? [],
                      notes: e.target.value,
                    },
                  })
                }
                placeholder="Document edge cases, auth expectations, or PR notes for your team..."
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3 text-xs leading-relaxed focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold">
                    Saved Response Examples (used by teskur mock)
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Save 200, 401, 422 payloads directly into Git YAML for local mock servers.
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={!lastResponse}
                  onClick={addCurrentAsExample}
                >
                  <Sparkles className="h-3 w-3 text-indigo-500" />
                  Save Last Response
                </Button>
              </div>
              {(request.examples ?? []).map((ex, idx) => (
                <div
                  key={ex.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums">
                        {ex.status}
                      </span>
                      <span className="text-xs font-medium">{ex.name}</span>
                    </div>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        onChange({
                          ...request,
                          examples: request.examples?.filter((_, i) => i !== idx),
                        })
                      }
                    >
                      <Trash2 className="h-3 w-3 text-rose-500" />
                    </Button>
                  </div>
                  {ex.body && (
                    <pre className="max-h-24 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)] p-2 font-mono text-[11px] text-[var(--text-secondary)]">
                      {ex.body}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
