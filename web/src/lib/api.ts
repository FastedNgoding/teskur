import type {
  CollectionConfig,
  ExecutionResult,
  RequestSpec,
  ResponseDiffResult,
  ShareStatusPayload,
  TunnelProvider,
  WorkspacePayload,
} from '../types';

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
      findings?: Array<{ key: string; reason: string }>;
      status?: number;
    };
    err.findings = data.findings;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export const api = {
  getWorkspace: () => apiJson<WorkspacePayload>('/api/workspace'),
  saveRequest: (request: RequestSpec) =>
    apiJson<RequestSpec>('/api/requests', { method: 'POST', body: JSON.stringify(request) }),
  deleteRequest: (collection: string, id: string) =>
    apiJson<{ ok: boolean }>(`/api/requests/${encodeURIComponent(collection)}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  saveCollection: (collection: CollectionConfig) =>
    apiJson<CollectionConfig>('/api/collections', { method: 'POST', body: JSON.stringify(collection) }),
  deleteCollection: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/collections/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  saveEnvironment: (
    name: string,
    scope: 'shared' | 'local',
    variables: Record<string, string>,
    allowSecretsInShared = false,
  ) =>
    apiJson<{ ok: boolean }>(`/api/environments/${encodeURIComponent(name)}`, {
      method: 'PUT',
      body: JSON.stringify({ scope, variables, allowSecretsInShared }),
    }),
  runRequest: (request: RequestSpec, environment: string, runtimeVars?: Record<string, string>) =>
    apiJson<{ result: ExecutionResult; runtimeVars: Record<string, string> }>('/api/run', {
      method: 'POST',
      body: JSON.stringify({ request, environment, runtimeVars }),
    }),
  introspectGraphQL: (url: string, headers: Record<string, string>, environment: string) =>
    apiJson<unknown>('/api/graphql/introspect', {
      method: 'POST',
      body: JSON.stringify({ url, headers, environment }),
    }),
  getHistory: (requestId?: string, limit = 50) => {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (requestId) qs.set('requestId', requestId);
    return apiJson<{ items: ExecutionResult[] }>(`/api/history?${qs.toString()}`);
  },
  clearHistory: () => apiJson<{ ok: boolean }>('/api/history', { method: 'DELETE' }),
  diffRuns: (leftId: string, rightId: string) =>
    apiJson<ResponseDiffResult>(
      `/api/diff?left=${encodeURIComponent(leftId)}&right=${encodeURIComponent(rightId)}`,
    ),
  importCurl: (command: string, collection?: string) =>
    apiJson<{ request: RequestSpec }>('/api/import/curl', {
      method: 'POST',
      body: JSON.stringify({ command, collection }),
    }),
  importPostman: (content: unknown, kind: 'collection' | 'environment' = 'collection') =>
    apiJson<{ collectionsCount?: number; requestsCount?: number; importedEnv?: string }>(
      '/api/import/postman',
      { method: 'POST', body: JSON.stringify({ content, kind }) },
    ),
  importOpenApi: (content: string) =>
    apiJson<{ baseUrl: string; collectionsCount: number; requestsCount: number }>(
      '/api/import/openapi',
      { method: 'POST', body: JSON.stringify({ content }) },
    ),
  exportPostmanCollection: (collection?: string) =>
    apiJson<unknown>(
      `/api/export/postman${collection ? `?collection=${encodeURIComponent(collection)}` : ''}`,
    ),
  exportPostmanEnv: (envName: string) =>
    apiJson<unknown>(`/api/export/postman?env=${encodeURIComponent(envName)}`),
  exportCurl: (request: RequestSpec, environment: string, resolveVars = false) =>
    apiJson<{ curl: string }>('/api/export/curl', {
      method: 'POST',
      body: JSON.stringify({ request, environment, resolveVars }),
    }),
  getShareStatus: () => apiJson<ShareStatusPayload>('/api/share'),
  startShare: (provider: TunnelProvider, mode: 'readonly' | 'collaborative') =>
    apiJson<ShareStatusPayload>('/api/share/start', {
      method: 'POST',
      body: JSON.stringify({ provider, mode }),
    }),
  stopShare: () => apiJson<ShareStatusPayload>('/api/share/stop', { method: 'POST' }),
  updateShare: (patch: { mode?: 'readonly' | 'collaborative'; regenerateToken?: boolean }) =>
    apiJson<ShareStatusPayload>('/api/share', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
};
