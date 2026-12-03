import crypto from 'node:crypto';
import type {
  AuthConfig,
  BodyConfig,
  CollectionConfig,
  HttpMethod,
  KeyValueItem,
  LoadedEnvironment,
  RequestSpec,
  SavedExample,
  WorkspaceSnapshot,
} from '../types/index.js';
import { sanitizeSegment } from '../storage/paths.js';
import { isSensitiveKeyName } from '../storage/secret-guard.js';

export const POSTMAN_V21_SCHEMA =
  'https://schema.getpostman.com/json/collection/v2.1.0/collection.json';

export interface PostmanKV {
  key: string;
  value?: string;
  type?: string;
  src?: string | string[];
  disabled?: boolean;
  description?: string;
}

export interface PostmanAuth {
  type: string;
  bearer?: PostmanKV[];
  basic?: PostmanKV[];
  apikey?: PostmanKV[];
  oauth2?: PostmanKV[];
}

export interface PostmanUrl {
  raw: string;
  protocol?: string;
  host?: string[];
  path?: string[];
  query?: PostmanKV[];
}

export interface PostmanRequest {
  method: string;
  header?: PostmanKV[];
  url: string | PostmanUrl;
  auth?: PostmanAuth;
  body?: {
    mode: 'raw' | 'urlencoded' | 'formdata' | 'graphql' | 'none';
    raw?: string;
    urlencoded?: PostmanKV[];
    formdata?: PostmanKV[];
    graphql?: { query: string; variables?: string };
    options?: { raw?: { language?: string } };
  };
  description?: string;
}

export interface PostmanResponse {
  id?: string;
  name: string;
  originalRequest?: PostmanRequest;
  status?: string;
  code?: number;
  header?: PostmanKV[];
  body?: string;
}

export interface PostmanItem {
  name: string;
  description?: string;
  auth?: PostmanAuth;
  item?: PostmanItem[];
  request?: PostmanRequest;
  response?: PostmanResponse[];
  event?: Array<{
    listen: 'prerequest' | 'test';
    script: { type: 'text/javascript'; exec: string[] };
  }>;
}

export interface PostmanCollectionV21 {
  info: {
    _postman_id: string;
    name: string;
    description?: string;
    schema: string;
  };
  item: PostmanItem[];
  auth?: PostmanAuth;
  variable?: PostmanKV[];
}

export interface PostmanEnvironment {
  id: string;
  name: string;
  values: Array<{
    key: string;
    value: string;
    type: 'default' | 'secret';
    enabled: boolean;
  }>;
  _postman_variable_scope: 'environment';
  _postman_exported_at: string;
  _postman_exported_using: string;
}

function toPostmanAuth(auth?: AuthConfig): PostmanAuth | undefined {
  if (!auth || auth.type === 'inherit') return undefined;
  if (auth.type === 'none') return { type: 'noauth' };
  if (auth.type === 'bearer') {
    return {
      type: 'bearer',
      bearer: [{ key: 'token', value: auth.token, type: 'string' }],
    };
  }
  if (auth.type === 'basic') {
    return {
      type: 'basic',
      basic: [
        { key: 'username', value: auth.username, type: 'string' },
        { key: 'password', value: auth.password, type: 'string' },
      ],
    };
  }
  if (auth.type === 'apikey') {
    return {
      type: 'apikey',
      apikey: [
        { key: 'key', value: auth.key, type: 'string' },
        { key: 'value', value: auth.value, type: 'string' },
        { key: 'in', value: auth.in, type: 'string' },
      ],
    };
  }
  if (auth.type === 'oauth2') {
    return {
      type: 'oauth2',
      oauth2: [
        { key: 'grant_type', value: auth.grantType, type: 'string' },
        { key: 'accessTokenUrl', value: auth.tokenUrl, type: 'string' },
        { key: 'clientId', value: auth.clientId, type: 'string' },
        ...(auth.clientSecret ? [{ key: 'clientSecret', value: auth.clientSecret, type: 'string' }] : []),
        ...(auth.scope ? [{ key: 'scope', value: auth.scope, type: 'string' }] : []),
      ],
    };
  }
  return undefined;
}

function fromPostmanAuth(auth?: PostmanAuth): AuthConfig | undefined {
  if (!auth) return undefined;
  const kvMap = (items?: PostmanKV[]) => {
    const out: Record<string, string> = {};
    for (const item of items ?? []) {
      out[item.key] = String(item.value ?? '');
    }
    return out;
  };

  switch (auth.type) {
    case 'noauth':
      return { type: 'none' };
    case 'bearer': {
      const m = kvMap(auth.bearer);
      return { type: 'bearer', token: m.token ?? '' };
    }
    case 'basic': {
      const m = kvMap(auth.basic);
      return { type: 'basic', username: m.username ?? '', password: m.password ?? '' };
    }
    case 'apikey': {
      const m = kvMap(auth.apikey);
      return {
        type: 'apikey',
        key: m.key ?? 'X-API-Key',
        value: m.value ?? '',
        in: m.in === 'query' ? 'query' : 'header',
      };
    }
    case 'oauth2': {
      const m = kvMap(auth.oauth2);
      const grant =
        m.grant_type === 'password' || m.grant_type === 'refresh_token'
          ? m.grant_type
          : 'client_credentials';
      return {
        type: 'oauth2',
        grantType: grant,
        tokenUrl: m.accessTokenUrl ?? '',
        clientId: m.clientId ?? '',
        clientSecret: m.clientSecret,
        scope: m.scope,
        accessTokenVar: 'ACCESS_TOKEN',
      };
    }
    default:
      return undefined;
  }
}

function buildPostmanUrl(req: RequestSpec): PostmanUrl {
  const query: PostmanKV[] = (req.params ?? []).map((p) => ({
    key: p.key,
    value: p.value,
    disabled: !p.enabled,
    description: p.description,
  }));

  const rawQuery = (req.params ?? [])
    .filter((p) => p.enabled && p.key)
    .map((p) => `${encodeURIComponent(p.key)}=${p.value}`)
    .join('&');

  const raw = rawQuery
    ? `${req.url}${req.url.includes('?') ? '&' : '?'}${rawQuery}`
    : req.url;

  return {
    raw,
    ...(query.length > 0 ? { query } : {}),
  };
}

function buildPostmanTests(req: RequestSpec): string[] {
  const lines: string[] = [];
  for (const a of req.assertions ?? []) {
    if (a.type === 'status' && a.op === 'eq' && typeof a.expected === 'number') {
      lines.push(
        `pm.test("Status code is ${a.expected}", function () { pm.response.to.have.status(${a.expected}); });`,
      );
    } else if (a.type === 'duration') {
      lines.push(
        `pm.test("Response time < ${a.expectedMs}ms", function () { pm.expect(pm.response.responseTime).to.be.below(${a.expectedMs}); });`,
      );
    } else if (a.type === 'json' && a.op === 'eq') {
      const propPath = a.path.replace(/^\$\.?/, '');
      lines.push(
        `pm.test("JSON ${a.path} equals", function () { var json = pm.response.json(); pm.expect(json.${propPath}).to.eql(${JSON.stringify(a.expected)}); });`,
      );
    }
  }
  for (const ex of req.extract ?? []) {
    if ((ex.from ?? 'body') === 'body') {
      const propPath = ex.path.replace(/^\$\.?/, '');
      lines.push(
        `pm.environment.set(${JSON.stringify(ex.var)}, pm.response.json().${propPath});`,
      );
    }
  }
  return lines;
}

function requestToPostmanItem(req: RequestSpec): PostmanItem {
  const pmHeaders: PostmanKV[] = (req.headers ?? []).map((h) => ({
    key: h.key,
    value: h.value,
    disabled: !h.enabled,
    description: h.description,
  }));

  let pmBody: PostmanRequest['body'] | undefined;
  if (req.protocol === 'graphql') {
    pmBody = {
      mode: 'graphql',
      graphql: {
        query: req.graphql?.query ?? '',
        variables: req.graphql?.variables ?? '',
      },
    };
  } else if (req.body && req.body.type !== 'none') {
    if (req.body.type === 'json') {
      pmBody = {
        mode: 'raw',
        raw: req.body.raw,
        options: { raw: { language: 'json' } },
      };
    } else if (req.body.type === 'raw') {
      pmBody = {
        mode: 'raw',
        raw: req.body.raw,
        options: { raw: { language: 'text' } },
      };
    } else if (req.body.type === 'urlencoded') {
      pmBody = {
        mode: 'urlencoded',
        urlencoded: req.body.items.map((item) => ({
          key: item.key,
          value: item.value,
          disabled: !item.enabled,
        })),
      };
    } else if (req.body.type === 'formdata') {
      pmBody = {
        mode: 'formdata',
        formdata: req.body.items.map((item) => ({
          key: item.key,
          value: item.value,
          type: item.type === 'file' ? 'file' : 'text',
          ...(item.filePath ? { src: item.filePath } : {}),
          disabled: !item.enabled,
        })),
      };
    }
  }

  const noteLines: string[] = [];
  if (req.meta?.notes) noteLines.push(req.meta.notes);
  if (req.meta?.status) noteLines.push(`Status: ${req.meta.status}`);
  if (req.meta?.owners?.length) noteLines.push(`Owners: ${req.meta.owners.join(', ')}`);

  const pmReq: PostmanRequest = {
    method: req.protocol === 'graphql' ? 'POST' : req.method,
    header: pmHeaders,
    url: buildPostmanUrl(req),
    auth: toPostmanAuth(req.auth),
    ...(pmBody ? { body: pmBody } : {}),
    ...(noteLines.length > 0 ? { description: noteLines.join('\n\n') } : {}),
  };

  const responses: PostmanResponse[] = (req.examples ?? []).map((ex) => ({
    id: ex.id,
    name: ex.name,
    originalRequest: pmReq,
    status: ex.statusText ?? String(ex.status),
    code: ex.status,
    header: Object.entries(ex.headers ?? {}).map(([key, value]) => ({ key, value })),
    body: ex.body ?? '',
  }));

  const testLines = buildPostmanTests(req);

  return {
    name: req.name,
    request: pmReq,
    response: responses,
    ...(testLines.length > 0
      ? {
          event: [
            {
              listen: 'test',
              script: { type: 'text/javascript', exec: testLines },
            },
          ],
        }
      : {}),
  };
}

export function exportToPostmanCollection(
  workspace: WorkspaceSnapshot,
  options?: { collectionId?: string },
): PostmanCollectionV21 {
  const targetCollections = options?.collectionId
    ? workspace.collections.filter((c) => c.id === options.collectionId)
    : workspace.collections;

  const items: PostmanItem[] = [];

  for (const col of targetCollections) {
    const colRequests = workspace.requests.filter((r) => r.collection === col.id);
    items.push({
      name: col.name,
      description: col.description,
      auth: toPostmanAuth(col.auth),
      item: colRequests.map(requestToPostmanItem),
    });
  }

  // Any orphan requests not matching known collections
  const knownIds = new Set(targetCollections.map((c) => c.id));
  if (!options?.collectionId) {
    for (const req of workspace.requests) {
      if (!knownIds.has(req.collection)) {
        items.push(requestToPostmanItem(req));
      }
    }
  }

  return {
    info: {
      _postman_id: crypto.randomUUID(),
      name: workspace.config.name,
      description: `Exported from teskur workspace "${workspace.config.name}"`,
      schema: POSTMAN_V21_SCHEMA,
    },
    item: items,
    auth: toPostmanAuth(workspace.config.auth),
  };
}

export function exportEnvironmentToPostman(
  env: LoadedEnvironment,
  options?: { includeLocalSecrets?: boolean },
): PostmanEnvironment {
  const source = options?.includeLocalSecrets ? env.merged : env.shared;
  const values = Object.entries(source).map(([key, value]) => ({
    key,
    value,
    type: (isSensitiveKeyName(key) ? 'secret' : 'default') as 'default' | 'secret',
    enabled: true,
  }));

  return {
    id: crypto.randomUUID(),
    name: env.name,
    values,
    _postman_variable_scope: 'environment',
    _postman_exported_at: new Date().toISOString(),
    _postman_exported_using: 'teskur/0.1.0',
  };
}

const VALID_METHODS = new Set<HttpMethod>([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);

function normalizeMethod(raw?: string): HttpMethod {
  const upper = (raw ?? 'GET').toUpperCase() as HttpMethod;
  return VALID_METHODS.has(upper) ? upper : 'GET';
}

function parsePostmanUrl(rawUrl: string | PostmanUrl | undefined): {
  url: string;
  params: KeyValueItem[];
} {
  if (!rawUrl) return { url: '', params: [] };
  if (typeof rawUrl === 'string') {
    return { url: rawUrl, params: [] };
  }

  let baseUrl = rawUrl.raw ?? '';
  const qIdx = baseUrl.indexOf('?');
  if (qIdx !== -1 && (rawUrl.query?.length ?? 0) > 0) {
    baseUrl = baseUrl.slice(0, qIdx);
  }

  const params: KeyValueItem[] = (rawUrl.query ?? []).map((q) => ({
    key: q.key,
    value: q.value ?? '',
    enabled: !q.disabled,
    description: q.description,
  }));

  return { url: baseUrl, params };
}

function parsePostmanBody(pmBody?: PostmanRequest['body']): {
  protocol: 'http' | 'graphql';
  body?: BodyConfig;
  graphql?: { query: string; variables?: string };
} {
  if (!pmBody || pmBody.mode === 'none') {
    return { protocol: 'http', body: { type: 'none' } };
  }

  if (pmBody.mode === 'graphql' && pmBody.graphql) {
    return {
      protocol: 'graphql',
      graphql: {
        query: pmBody.graphql.query ?? '',
        variables: pmBody.graphql.variables,
      },
    };
  }

  if (pmBody.mode === 'raw') {
    const lang = pmBody.options?.raw?.language;
    const raw = pmBody.raw ?? '';
    const looksJson =
      lang === 'json' || (raw.trim().startsWith('{') || raw.trim().startsWith('['));
    return {
      protocol: 'http',
      body: looksJson
        ? { type: 'json', raw }
        : { type: 'raw', contentType: 'text/plain', raw },
    };
  }

  if (pmBody.mode === 'urlencoded') {
    return {
      protocol: 'http',
      body: {
        type: 'urlencoded',
        items: (pmBody.urlencoded ?? []).map((item) => ({
          key: item.key,
          value: item.value ?? '',
          enabled: !item.disabled,
        })),
      },
    };
  }

  if (pmBody.mode === 'formdata') {
    return {
      protocol: 'http',
      body: {
        type: 'formdata',
        items: (pmBody.formdata ?? []).map((item) => ({
          key: item.key,
          value: item.value ?? '',
          enabled: !item.disabled,
          type: item.type === 'file' ? 'file' : 'text',
          filePath: Array.isArray(item.src) ? item.src[0] : item.src,
        })),
      },
    };
  }

  return { protocol: 'http', body: { type: 'none' } };
}

export function importFromPostmanCollection(rawJson: unknown): {
  collections: CollectionConfig[];
  requests: RequestSpec[];
  workspaceAuth?: AuthConfig;
} {
  const doc = rawJson as PostmanCollectionV21;
  if (!doc || !Array.isArray(doc.item)) {
    throw new Error('Invalid Postman v2.1 collection: missing "item" array');
  }

  const collections: CollectionConfig[] = [];
  const requests: RequestSpec[] = [];
  const defaultCollectionId = sanitizeSegment(doc.info?.name || 'imported');

  const ensureCollection = (id: string, name: string, description?: string, auth?: PostmanAuth) => {
    if (!collections.some((c) => c.id === id)) {
      collections.push({
        id,
        name,
        description,
        auth: fromPostmanAuth(auth),
      });
    }
  };

  let orderCounter = 1;

  const walkItems = (items: PostmanItem[], folderPath: string[], parentAuth?: PostmanAuth) => {
    for (const item of items) {
      if (Array.isArray(item.item)) {
        const nextPath = [...folderPath, item.name];
        const colId = sanitizeSegment(nextPath.join('-'));
        ensureCollection(colId, nextPath.join(' / '), item.description, item.auth ?? parentAuth);
        walkItems(item.item, nextPath, item.auth ?? parentAuth);
      } else if (item.request) {
        const colId =
          folderPath.length > 0 ? sanitizeSegment(folderPath.join('-')) : defaultCollectionId;
        if (folderPath.length === 0) {
          ensureCollection(colId, doc.info?.name || 'Imported', doc.info?.description, doc.auth);
        }

        const { url, params } = parsePostmanUrl(item.request.url);
        const { protocol, body, graphql } = parsePostmanBody(item.request.body);
        const headers: KeyValueItem[] = (item.request.header ?? []).map((h) => ({
          key: h.key,
          value: h.value ?? '',
          enabled: !h.disabled,
          description: h.description,
        }));

        const examples: SavedExample[] = (item.response ?? []).map((res, idx) => {
          const exHeaders: Record<string, string> = {};
          for (const h of res.header ?? []) {
            if (h.key) exHeaders[h.key] = String(h.value ?? '');
          }
          return {
            id: sanitizeSegment(res.id || res.name || `ex-${idx + 1}`),
            name: res.name || `Example ${idx + 1}`,
            status: res.code ?? 200,
            statusText: res.status,
            headers: exHeaders,
            body: res.body ?? '',
          };
        });

        const baseSlug = sanitizeSegment(item.name || `req-${orderCounter}`);
        const uniqueId = requests.some((r) => r.collection === colId && r.id === baseSlug)
          ? `${baseSlug}-${orderCounter}`
          : baseSlug;

        requests.push({
          id: uniqueId,
          name: item.name || uniqueId,
          collection: colId,
          protocol,
          method: protocol === 'graphql' ? 'POST' : normalizeMethod(item.request.method),
          url,
          params: params.length > 0 ? params : undefined,
          headers: headers.length > 0 ? headers : undefined,
          auth: fromPostmanAuth(item.request.auth),
          body,
          graphql,
          examples: examples.length > 0 ? examples : undefined,
          meta: {
            status: 'ready',
            owners: [],
            tags: [],
            ...(item.request.description ? { notes: item.request.description } : {}),
          },
          order: orderCounter++,
        });
      }
    }
  };

  walkItems(doc.item, [], doc.auth);

  return {
    collections,
    requests,
    workspaceAuth: fromPostmanAuth(doc.auth),
  };
}

export function importFromPostmanEnvironment(rawJson: unknown): {
  name: string;
  shared: Record<string, string>;
  local: Record<string, string>;
} {
  const env = rawJson as PostmanEnvironment;
  if (!env || !Array.isArray(env.values)) {
    throw new Error('Invalid Postman environment JSON: missing "values" array');
  }

  const shared: Record<string, string> = {};
  const local: Record<string, string> = {};

  for (const entry of env.values) {
    if (!entry.key || entry.enabled === false) continue;
    if (entry.type === 'secret' || isSensitiveKeyName(entry.key)) {
      local[entry.key] = String(entry.value ?? '');
    } else {
      shared[entry.key] = String(entry.value ?? '');
    }
  }

  return {
    name: sanitizeSegment(env.name || 'imported'),
    shared,
    local,
  };
}
