import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FolderPlus,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../lib/api';
import { cn, getMethodTextColor, slugify } from '../lib/utils';
import type {
  AuthConfig,
  CollectionConfig,
  HttpMethod,
  LoadedEnvironment,
  Protocol,
  RequestSpec,
  ShareStatusPayload,
  TunnelProvider,
} from '../types';
import { Button, Checkbox, CustomSelect, Input, Modal } from './ui';

function mapRecordToRows(rec: Record<string, string>): Array<{ key: string; value: string }> {
  return Object.entries(rec).map(([key, value]) => ({ key, value }));
}

function rowsToRecord(rows: Array<{ key: string; value: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) {
    if (r.key.trim()) out[r.key.trim()] = r.value;
  }
  return out;
}

export function NewCollectionModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (collection: CollectionConfig) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [authType, setAuthType] = useState<'none' | 'bearer'>('none');
  const [tokenVar, setTokenVar] = useState('{{API_TOKEN}}');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName('');
      setDescription('');
      setAuthType('none');
      setTokenVar('{{API_TOKEN}}');
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const created = await api.saveCollection({
        id: slugify(name),
        name: name.trim(),
        description: description.trim() || undefined,
        auth:
          authType === 'bearer'
            ? { type: 'bearer', token: tokenVar || '{{API_TOKEN}}' }
            : { type: 'none' },
      });
      await onCreated(created);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New Collection"
      subtitle="Creates a Git-tracked folder inside .teskur/collections/."
      maxWidth="max-w-md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
            Collection Name
          </label>
          <Input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Payments API"
            className="h-8"
          />
          {name.trim() && (
            <div className="mt-1 font-mono text-[10px] text-[var(--text-muted)]">
              Directory: .teskur/collections/{slugify(name)}/
            </div>
          )}
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
            Description (optional)
          </label>
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Billing, invoices, and webhook endpoints"
            className="h-8"
          />
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
            Inherited Auth
          </label>
          <CustomSelect
            value={authType}
            onChange={(v) => setAuthType(v as 'none' | 'bearer')}
            options={[
              { value: 'none', label: 'No Auth' },
              { value: 'bearer', label: 'Bearer Token (Inherited)' },
            ]}
            className="w-full"
          />
        </div>

        {authType === 'bearer' && (
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Bearer Token Variable
            </label>
            <Input
              value={tokenVar}
              onChange={(e) => setTokenVar(e.target.value)}
              className="font-mono h-8"
            />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={!name.trim() || saving}>
            <FolderPlus className="h-3.5 w-3.5" />
            {saving ? 'Creating...' : 'Create Collection'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function NewRequestModal({
  open,
  onClose,
  collections,
  defaultCollection,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  collections: CollectionConfig[];
  defaultCollection: string;
  onCreated: (req: RequestSpec) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [collection, setCollection] = useState(defaultCollection);
  const [protocol, setProtocol] = useState<Protocol>('http');
  const [method, setMethod] = useState<HttpMethod>('GET');
  const [url, setUrl] = useState('{{BASE_URL}}/api/v1/resource');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName('');
      setCollection(defaultCollection || collections[0]?.id || 'core');
      setProtocol('http');
      setMethod('GET');
      setUrl('{{BASE_URL}}/api/v1/resource');
    }
  }, [open, defaultCollection, collections]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalName = name.trim() || `${method} Endpoint`;
    setSaving(true);
    try {
      const created = await api.saveRequest({
        id: `${slugify(finalName)}-${Date.now().toString(36).slice(-4)}`,
        name: finalName,
        collection: collection || 'core',
        protocol,
        method: protocol === 'graphql' ? 'POST' : method,
        url: url.trim() || '{{BASE_URL}}/endpoint',
        headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
        assertions: [{ type: 'status', op: 'eq', expected: 200 }],
        meta: { status: 'wip', owners: [], tags: [] },
      });
      await onCreated(created);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="New Request"
      subtitle="Save a new REST, GraphQL, WebSocket, or SSE endpoint to YAML."
      maxWidth="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Request Name
            </label>
            <Input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Get Customer Profile"
              className="h-8"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Collection
            </label>
            <CustomSelect
              value={collection}
              onChange={setCollection}
              options={collections.map((c) => ({ value: c.id, label: c.name }))}
              className="w-full"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Protocol
            </label>
            <CustomSelect
              value={protocol}
              onChange={(v) => setProtocol(v as Protocol)}
              options={[
                { value: 'http', label: 'HTTP / REST' },
                { value: 'graphql', label: 'GraphQL' },
                { value: 'websocket', label: 'WebSocket' },
                { value: 'sse', label: 'Server-Sent Events' },
              ]}
              className="w-full"
            />
          </div>
          {protocol === 'http' && (
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                Method
              </label>
              <CustomSelect
                value={method}
                onChange={(v) => setMethod(v as HttpMethod)}
                options={(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as HttpMethod[]).map(
                  (m) => ({
                    value: m,
                    label: m,
                    colorClass: `font-mono font-semibold ${getMethodTextColor(m)}`,
                  }),
                )}
                className="w-full"
              />
            </div>
          )}
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
            Target URL
          </label>
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="{{BASE_URL}}/api/v1/users"
            className="font-mono h-8"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            <Plus className="h-3.5 w-3.5" />
            {saving ? 'Creating...' : 'Create Request'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmDeleteModal({
  target,
  onClose,
  onConfirm,
}: {
  target: { kind: 'request' | 'collection'; title: string; subtitle: string } | null;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [deleting, setDeleting] = useState(false);

  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title={target?.kind === 'collection' ? 'Delete Collection' : 'Delete Request'}
      subtitle={target?.subtitle}
      maxWidth="max-w-sm"
    >
      <div className="space-y-4">
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          Are you sure you want to remove <strong className="text-[var(--text-primary)]">{target?.title}</strong>?
          This deletes the YAML file from <code className="text-[11px]">.teskur/</code>.
        </p>
        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={deleting}
            onClick={async () => {
              setDeleting(true);
              try {
                await onConfirm();
                onClose();
              } finally {
                setDeleting(false);
              }
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {deleting ? 'Deleting...' : 'Delete'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function EnvironmentModal({
  open,
  onClose,
  environments,
  activeEnv,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  environments: LoadedEnvironment[];
  activeEnv: string;
  onSaved: () => Promise<void>;
}) {
  const [selectedEnv, setSelectedEnv] = useState(activeEnv);
  const [newEnvName, setNewEnvName] = useState('');
  const [sharedRows, setSharedRows] = useState<Array<{ key: string; value: string }>>([]);
  const [localRows, setLocalRows] = useState<Array<{ key: string; value: string }>>([]);
  const [guardError, setGuardError] = useState<{
    message: string;
    findings: Array<{ key: string; reason: string }>;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setSelectedEnv(activeEnv);
  }, [open, activeEnv]);

  useEffect(() => {
    const env = environments.find((e) => e.name === selectedEnv);
    setSharedRows(
      env ? mapRecordToRows(env.shared) : [{ key: 'BASE_URL', value: 'http://localhost:3000' }],
    );
    setLocalRows(env ? mapRecordToRows(env.local) : [{ key: 'API_TOKEN', value: '' }]);
    setGuardError(null);
  }, [selectedEnv, environments]);

  const handleSave = async () => {
    setSaving(true);
    setGuardError(null);
    try {
      await api.saveEnvironment(selectedEnv, 'shared', rowsToRecord(sharedRows));
      await api.saveEnvironment(selectedEnv, 'local', rowsToRecord(localRows));
      await onSaved();
      onClose();
    } catch (err) {
      const e = err as Error & { findings?: Array<{ key: string; reason: string }> };
      setGuardError({
        message: e.message,
        findings: e.findings ?? [],
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateEnv = async () => {
    const clean = slugify(newEnvName);
    if (!newEnvName.trim() || !clean) return;
    await api.saveEnvironment(clean, 'shared', { BASE_URL: 'https://api.example.com' });
    await api.saveEnvironment(clean, 'local', { API_TOKEN: '' });
    setNewEnvName('');
    await onSaved();
    setSelectedEnv(clean);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Environments & Secret Guard"
      subtitle="Shared YAML is Git-committed. Local YAML is gitignored for tokens & passwords."
      maxWidth="max-w-3xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {environments.map((env) => (
              <button
                key={env.name}
                onClick={() => setSelectedEnv(env.name)}
                className={cn(
                  'rounded-lg border px-2.5 py-1 font-mono text-xs font-medium cursor-pointer transition-colors',
                  env.name === selectedEnv
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-indigo-600 dark:text-indigo-300'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]',
                )}
              >
                {env.name}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            <Input
              value={newEnvName}
              onChange={(e) => setNewEnvName(e.target.value)}
              placeholder="New env (e.g. qa)"
              className="w-36"
            />
            <Button size="sm" onClick={handleCreateEnv}>
              Add Env
            </Button>
          </div>
        </div>

        {guardError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {guardError.message}
            </div>
            {guardError.findings.length > 0 && (
              <ul className="mt-1.5 list-disc pl-5 space-y-0.5 font-mono text-[11px]">
                {guardError.findings.map((f) => (
                  <li key={f.key}>
                    {f.key}: {f.reason}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                {selectedEnv}.shared.yaml
              </div>
              <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                Git-tracked
              </span>
            </div>
            <div className="space-y-1.5">
              {sharedRows.map((row, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
                  <Input
                    value={row.key}
                    onChange={(e) =>
                      setSharedRows(
                        sharedRows.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)),
                      )
                    }
                    placeholder="KEY"
                    className="font-mono text-[11px]"
                  />
                  <Input
                    value={row.value}
                    onChange={(e) =>
                      setSharedRows(
                        sharedRows.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)),
                      )
                    }
                    placeholder="Value"
                    className="font-mono text-[11px]"
                  />
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setSharedRows(sharedRows.filter((_, i) => i !== idx))}
                  >
                    ×
                  </Button>
                </div>
              ))}
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setSharedRows([...sharedRows, { key: '', value: '' }])}
              >
                + Add shared variable
              </Button>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Lock className="h-3.5 w-3.5 text-amber-500" />
                {selectedEnv}.local.yaml
              </div>
              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                Gitignored
              </span>
            </div>
            <div className="space-y-1.5">
              {localRows.map((row, idx) => (
                <div key={idx} className="grid grid-cols-[1fr_1fr_auto] gap-1.5">
                  <Input
                    value={row.key}
                    onChange={(e) =>
                      setLocalRows(
                        localRows.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r)),
                      )
                    }
                    placeholder="SECRET_KEY"
                    className="font-mono text-[11px]"
                  />
                  <Input
                    type="password"
                    value={row.value}
                    onChange={(e) =>
                      setLocalRows(
                        localRows.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r)),
                      )
                    }
                    placeholder="Secret value"
                    className="font-mono text-[11px]"
                  />
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setLocalRows(localRows.filter((_, i) => i !== idx))}
                  >
                    ×
                  </Button>
                </div>
              ))}
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setLocalRows([...localRows, { key: '', value: '' }])}
              >
                + Add local secret
              </Button>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border-subtle)]">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save Environment'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function ImportExportModal({
  open,
  onClose,
  activeCollection,
  activeEnv,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  activeCollection: string;
  activeEnv: string;
  onImported: (newRequest?: RequestSpec) => Promise<void>;
}) {
  const [tab, setTab] = useState<'curl' | 'postman' | 'openapi' | 'export'>('curl');
  const [text, setText] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleImportCurl = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { request } = await api.importCurl(text, activeCollection);
      await api.saveRequest(request);
      setStatusMsg(`Imported "${request.name}"`);
      await onImported(request);
      onClose();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleImportPostman = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const parsed = JSON.parse(text);
      const isEnv =
        parsed._postman_variable_scope === 'environment' || Array.isArray(parsed.values);
      const res = await api.importPostman(parsed, isEnv ? 'environment' : 'collection');
      setStatusMsg(
        isEnv
          ? `Imported Postman environment "${res.importedEnv}"`
          : `Imported ${res.requestsCount} requests across ${res.collectionsCount} collections`,
      );
      await onImported();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleImportOpenApi = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.importOpenApi(text);
      setStatusMsg(`Imported ${res.requestsCount} OpenAPI endpoints (base URL: ${res.baseUrl})`);
      await onImported();
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const content = await file.text();
    setText(content);
  };

  const downloadJson = (data: unknown, filename: string) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import & Export"
      subtitle="Two-way Postman v2.1 compatibility, OpenAPI 3.x / Swagger, and cURL."
    >
      <div className="space-y-3.5">
        <div className="flex gap-1 border-b border-[var(--border-subtle)] pb-2.5">
          {[
            { id: 'curl', label: 'Paste cURL' },
            { id: 'postman', label: 'Import Postman v2.1' },
            { id: 'openapi', label: 'Import OpenAPI 3.x' },
            { id: 'export', label: 'Export Postman v2.1' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setTab(item.id as typeof tab);
                setErrorMsg(null);
                setStatusMsg(null);
              }}
              className={cn(
                'rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer transition-colors',
                tab === item.id
                  ? 'bg-[var(--accent)] text-white shadow-2xs'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]',
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab === 'export' ? (
          <div className="space-y-3 py-1">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold">Postman Collection v2.1</div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  Exports collections, inherited auth, saved response examples, and assertion tests.
                </div>
              </div>
              <Button
                variant="primary"
                onClick={async () => {
                  const data = await api.exportPostmanCollection();
                  downloadJson(data, 'teskur.postman_collection.json');
                }}
              >
                <Download className="h-3.5 w-3.5" />
                Download .json
              </Button>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-semibold">Postman Environment ({activeEnv})</div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  Exports shared variables cleanly without leaking local gitignored secrets.
                </div>
              </div>
              <Button
                variant="secondary"
                onClick={async () => {
                  const data = await api.exportPostmanEnv(activeEnv);
                  downloadJson(data, `${activeEnv}.postman_environment.json`);
                }}
              >
                <Download className="h-3.5 w-3.5" />
                Download Env
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {tab !== 'curl' && (
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 cursor-pointer hover:bg-[var(--bg-muted)]">
                <Upload className="h-3.5 w-3.5" />
                Choose file from disk
                <input type="file" className="hidden" onChange={handleFileUpload} />
              </label>
            )}
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={9}
              placeholder={
                tab === 'curl'
                  ? "curl -X POST 'https://api.example.com/v1/login' -H 'Content-Type: application/json' -d '{\"email\":\"dev@teskur.io\"}'"
                  : tab === 'postman'
                    ? 'Paste Postman v2.1 Collection or Environment JSON...'
                    : 'Paste OpenAPI 3.x / Swagger YAML or JSON...'
              }
              className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
            {errorMsg && <div className="text-xs text-rose-500 font-medium">{errorMsg}</div>}
            {statusMsg && (
              <div className="flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                <Check className="h-3.5 w-3.5" /> {statusMsg}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
              <Button
                variant="primary"
                onClick={
                  tab === 'curl'
                    ? handleImportCurl
                    : tab === 'postman'
                      ? handleImportPostman
                      : handleImportOpenApi
                }
              >
                Import
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function CollectionSettingsModal({
  open,
  onClose,
  collection,
  requests,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  collection: CollectionConfig | null;
  requests: RequestSpec[];
  onSaved: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<CollectionConfig | null>(collection);

  useEffect(() => {
    setDraft(collection);
  }, [collection]);

  if (!draft) return null;

  const auth: AuthConfig = draft.auth ?? { type: 'none' };

  const handleSave = async () => {
    await api.saveCollection(draft);
    await onSaved();
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Collection Settings · ${draft.name}`}
      subtitle="Configure inherited collection-level Auth and automatic 401 token refresh hook."
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Collection Name
            </label>
            <Input
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Inherited Auth Type
            </label>
            <CustomSelect
              className="w-full"
              value={auth.type}
              onChange={(t) => {
                if (t === 'bearer')
                  setDraft({ ...draft, auth: { type: 'bearer', token: '{{API_TOKEN}}' } });
                else if (t === 'basic')
                  setDraft({ ...draft, auth: { type: 'basic', username: '', password: '' } });
                else if (t === 'apikey')
                  setDraft({
                    ...draft,
                    auth: { type: 'apikey', key: 'X-API-Key', value: '{{API_KEY}}', in: 'header' },
                  });
                else if (t === 'oauth2')
                  setDraft({
                    ...draft,
                    auth: {
                      type: 'oauth2',
                      grantType: 'client_credentials',
                      tokenUrl: '{{BASE_URL}}/oauth/token',
                      clientId: '{{CLIENT_ID}}',
                      clientSecret: '{{CLIENT_SECRET}}',
                      accessTokenVar: 'ACCESS_TOKEN',
                    },
                  });
                else setDraft({ ...draft, auth: { type: 'none' } });
              }}
              options={[
                { value: 'none', label: 'No Auth' },
                { value: 'bearer', label: 'Bearer Token' },
                { value: 'basic', label: 'Basic Auth' },
                { value: 'apikey', label: 'API Key' },
                { value: 'oauth2', label: 'OAuth 2.0' },
              ]}
            />
          </div>
        </div>

        {auth.type === 'bearer' && (
          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
              Bearer Token
            </label>
            <Input
              value={auth.token}
              onChange={(e) => setDraft({ ...draft, auth: { ...auth, token: e.target.value } })}
              className="font-mono"
            />
          </div>
        )}

        <div className="rounded-xl border border-[var(--border-subtle)] p-3.5 space-y-2.5 bg-[var(--bg-subtle)]">
          <div className="text-xs font-semibold">Automatic 401 Token Refresh Hook</div>
          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
            When any request in this collection returns 401 Unauthorized, teskur automatically runs
            the refresh request and retries once.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
            <Checkbox
              checked={Boolean(draft.on401?.enabled)}
              onChange={(enabled) =>
                setDraft({
                  ...draft,
                  on401: {
                    enabled,
                    retryOn401: true,
                    refreshRequestId: draft.on401?.refreshRequestId ?? '',
                  },
                })
              }
              label="Enable 401 auto-refresh"
            />
            <CustomSelect
              value={draft.on401?.refreshRequestId ?? ''}
              onChange={(val) =>
                setDraft({
                  ...draft,
                  on401: {
                    enabled: true,
                    retryOn401: true,
                    refreshRequestId: val,
                  },
                })
              }
              placeholder="Select refresh request..."
              options={[
                { value: '', label: 'None' },
                ...requests.map((r) => ({ value: r.id, label: `${r.name} (${r.id})` })),
              ]}
              className="w-full"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave}>
            Save Collection
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function OnlineShareModal({
  open,
  onClose,
  onStatusChanged,
  onNotify,
}: {
  open: boolean;
  onClose: () => void;
  onStatusChanged: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [status, setStatus] = useState<ShareStatusPayload | null>(null);
  const [provider, setProvider] = useState<TunnelProvider>('auto');
  const [mode, setMode] = useState<'readonly' | 'collaborative'>('readonly');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadStatus = async () => {
    try {
      const s = await api.getShareStatus();
      setStatus(s);
      setMode(s.mode);
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  useEffect(() => {
    if (open) {
      setErrorMsg(null);
      void loadStatus();
    }
  }, [open]);

  const handleStart = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const s = await api.startShare(provider, mode);
      setStatus(s);
      await onStatusChanged();
      onNotify(`Online share active via ${s.provider}`, 'success');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const s = await api.stopShare();
      setStatus(s);
      await onStatusChanged();
      onNotify('Online share tunnel stopped', 'info');
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleModeChange = async (nextMode: 'readonly' | 'collaborative') => {
    setMode(nextMode);
    if (status && !status.isRemoteViewer) {
      const updated = await api.updateShare({ mode: nextMode });
      setStatus(updated);
      await onStatusChanged();
    }
  };

  const handleRegenerateToken = async () => {
    const updated = await api.updateShare({ regenerateToken: true });
    setStatus(updated);
    await onStatusChanged();
    onNotify('Share access token rotated', 'info');
  };

  const copyShareUrl = async () => {
    const target = status?.shareUrl || status?.publicUrl;
    if (!target) return;
    await navigator.clipboard.writeText(target);
    setCopied(true);
    onNotify('Copied online share link', 'success');
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Share Online (Live Tunnel)"
      subtitle="Expose your local workbench securely over HTTPS without cloud lock-in."
      maxWidth="max-w-lg"
    >
      <div className="space-y-4">
        {status?.isRemoteViewer ? (
          <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3.5 text-xs space-y-1.5">
            <div className="font-semibold text-cyan-700 dark:text-cyan-300">
              Connected to Remote Shared Session
            </div>
            <p className="text-[var(--text-secondary)]">
              Access mode: <strong className="font-mono">{status.mode}</strong>. Local secret
              variables from the host&apos;s <code>.local.yaml</code> are automatically masked.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Tunnel Provider
                </label>
                <CustomSelect
                  value={provider}
                  onChange={(v) => setProvider(v as TunnelProvider)}
                  disabled={Boolean(status?.active)}
                  options={[
                    { value: 'auto', label: 'Auto (Cloudflare → SSH)' },
                    { value: 'cloudflared', label: 'Cloudflare Quick Tunnel' },
                    { value: 'localhost-run', label: 'SSH (localhost.run)' },
                    { value: 'pinggy', label: 'SSH (Pinggy Port 443)' },
                  ]}
                  className="w-full"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">
                  Visitor Permission
                </label>
                <CustomSelect
                  value={mode}
                  onChange={(v) => void handleModeChange(v as 'readonly' | 'collaborative')}
                  options={[
                    { value: 'readonly', label: 'Read-Only + Run Tests' },
                    { value: 'collaborative', label: 'Collaborative (Allow Edits)' },
                  ]}
                  className="w-full"
                />
              </div>
            </div>

            {status?.active && status.shareUrl ? (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                    Online via {status.provider}
                  </span>
                  <Button variant="ghost" size="xs" onClick={handleRegenerateToken}>
                    <RefreshCw className="h-3 w-3" /> Rotate Token
                  </Button>
                </div>

                <div className="flex items-center gap-1.5">
                  <Input
                    readOnly
                    value={status.shareUrl}
                    className="font-mono text-[11px] bg-[var(--bg-surface)] h-8"
                  />
                  <Button variant="primary" size="md" onClick={copyShareUrl}>
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </Button>
                </div>

                <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <Lock className="h-3 w-3 shrink-0 text-amber-500" />
                  <span>
                    Token-gated link. Values in <code>*.local.yaml</code> are automatically masked
                    for remote visitors.
                  </span>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5 text-xs text-[var(--text-secondary)] space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                  <Globe className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Instant Public HTTPS Link
                </div>
                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                  Creates an encrypted tunnel directly to your local server with a one-time access
                  token and automatic <code>.local.yaml</code> secret masking.
                </p>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
                {errorMsg}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
              <Button variant="secondary" onClick={onClose}>
                Close
              </Button>
              {status?.active ? (
                <Button variant="danger" onClick={handleStop} disabled={busy}>
                  <Square className="h-3 w-3 fill-current" />
                  {busy ? 'Stopping...' : 'Stop Online Share'}
                </Button>
              ) : (
                <Button variant="primary" onClick={handleStart} disabled={busy}>
                  <Globe className="h-3.5 w-3.5" />
                  {busy ? 'Starting Tunnel...' : 'Go Online'}
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
