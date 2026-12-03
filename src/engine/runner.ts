import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import type {
  CollectionConfig,
  CookieItem,
  ExecutionResult,
  RequestSpec,
  WorkspaceSnapshot,
} from '../types/index.js';
import { appendHistory, updateLocalEnvVariable } from '../storage/index.js';
import { evaluateAssertions } from './assertions.js';
import { applyAuth, fetchOAuth2Token, resolveEffectiveAuth } from './auth.js';
import { extractVariables } from './extractor.js';
import { interpolateString, mergeVariableScopes } from './variables.js';

export interface RunRequestOptions {
  environment?: string;
  runtimeVars?: Record<string, string>;
  workspace?: WorkspaceSnapshot;
  rootDir?: string;
  saveHistory?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Internal recursion guard for 401 refresh retries */
  _isRetry?: boolean;
}

export function parseSetCookieHeaders(setCookies: string[]): CookieItem[] {
  return setCookies
    .map((raw) => {
      const parts = raw.split(';').map((p) => p.trim());
      const [nameVal, ...attrs] = parts;
      if (!nameVal || !nameVal.includes('=')) return null;
      const eqIdx = nameVal.indexOf('=');
      const item: CookieItem = {
        name: nameVal.slice(0, eqIdx).trim(),
        value: nameVal.slice(eqIdx + 1).trim(),
      };
      for (const attr of attrs) {
        const [k, ...vParts] = attr.split('=');
        const key = k.trim().toLowerCase();
        const val = vParts.join('=').trim();
        if (key === 'domain') item.domain = val;
        else if (key === 'path') item.path = val;
        else if (key === 'expires') item.expires = val;
        else if (key === 'httponly') item.httpOnly = true;
        else if (key === 'secure') item.secure = true;
        else if (key === 'samesite') item.sameSite = val;
      }
      return item;
    })
    .filter((c): c is CookieItem => c !== null);
}

export async function runRequest(
  request: RequestSpec,
  options: RunRequestOptions = {},
): Promise<ExecutionResult> {
  const workspace = options.workspace;
  const envName = options.environment ?? workspace?.config.defaultEnvironment ?? 'local';
  const envData = workspace?.environments.find((e) => e.name === envName);
  const collection: CollectionConfig | undefined = workspace?.collections.find(
    (c) => c.id === request.collection,
  );
  const runtimeVars = options.runtimeVars ?? {};

  const preVars: Record<string, string> = {};
  if (request.preRequest?.setVars) {
    const baseScope = mergeVariableScopes(envData?.merged, collection?.variables, runtimeVars);
    for (const [k, v] of Object.entries(request.preRequest.setVars)) {
      preVars[k] = interpolateString(v, baseScope);
    }
  }

  const vars = mergeVariableScopes(envData?.merged, collection?.variables, runtimeVars, preVars);
  const fetchImpl = options.fetchImpl ?? fetch;

  if (request.protocol === 'websocket') {
    return runWebSocketOnce(request, vars, envName, options);
  }

  if (request.protocol === 'sse') {
    return runSseOnce(request, vars, envName, collection, workspace, options, fetchImpl);
  }

  const result = await executeHttpOrGraphql(
    request,
    vars,
    envName,
    collection,
    workspace,
    options,
    fetchImpl,
  );

  // Automatic 401 token refresh hook
  const refreshHook = collection?.on401 ?? workspace?.config.on401;
  if (
    !options._isRetry &&
    result.response.status === 401 &&
    refreshHook?.enabled !== false &&
    refreshHook?.retryOn401 !== false
  ) {
    const refreshed = await attemptTokenRefresh(
      request,
      collection,
      workspace,
      vars,
      runtimeVars,
      options,
      fetchImpl,
    );
    if (refreshed) {
      const retried = await runRequest(request, {
        ...options,
        runtimeVars,
        _isRetry: true,
      });
      retried.refreshedAuth = true;
      return retried;
    }
  }

  // Extract response variables for chaining
  const extracted = extractVariables(request.extract, {
    status: result.response.status,
    headers: result.response.headers,
    body: result.response.body,
  });
  result.extracted = extracted;

  for (const item of extracted) {
    runtimeVars[item.var] = item.value;
    vars[item.var] = item.value;
    if (item.persisted && options.rootDir) {
      await updateLocalEnvVariable(options.rootDir, envName, item.var, item.value);
    }
  }

  // Evaluate assertions after extraction so var assertions see newly extracted vars
  result.assertions = evaluateAssertions(request.assertions, {
    status: result.response.status,
    durationMs: result.response.durationMs,
    headers: result.response.headers,
    body: result.response.body,
    vars,
  });

  if (options.saveHistory !== false && options.rootDir) {
    await appendHistory(options.rootDir, result);
  }

  return result;
}

async function attemptTokenRefresh(
  request: RequestSpec,
  collection: CollectionConfig | undefined,
  workspace: WorkspaceSnapshot | undefined,
  vars: Record<string, string>,
  runtimeVars: Record<string, string>,
  options: RunRequestOptions,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  const hook = collection?.on401 ?? workspace?.config.on401;
  if (hook?.refreshRequestId && workspace) {
    const refreshReq = workspace.requests.find((r) => r.id === hook.refreshRequestId);
    if (refreshReq) {
      const res = await runRequest(refreshReq, {
        ...options,
        runtimeVars,
        saveHistory: false,
        _isRetry: true,
      });
      return res.response.status >= 200 && res.response.status < 300;
    }
  }

  const hookOAuth = hook?.oauth2;
  const effectiveAuth = resolveEffectiveAuth(request, collection, workspace?.config);
  const oauth =
    hookOAuth?.type === 'oauth2'
      ? hookOAuth
      : effectiveAuth.type === 'oauth2'
        ? effectiveAuth
        : null;

  if (oauth) {
    const fetched = await fetchOAuth2Token(oauth, vars, fetchImpl);
    const varName = oauth.accessTokenVar || 'ACCESS_TOKEN';
    runtimeVars[varName] = fetched.accessToken;
    return true;
  }

  return false;
}

async function buildHttpRequestInit(
  request: RequestSpec,
  vars: Record<string, string>,
  collection: CollectionConfig | undefined,
  workspace: WorkspaceSnapshot | undefined,
  fetchImpl: typeof fetch,
): Promise<{
  finalUrl: string;
  method: string;
  headers: Record<string, string>;
  body: RequestInit['body'];
  bodyPreview?: string;
}> {
  const rawUrl = interpolateString(request.url, vars);
  const urlObj = new URL(rawUrl);

  // Query params
  for (const param of request.params ?? []) {
    if (!param.enabled || !param.key) continue;
    urlObj.searchParams.append(
      interpolateString(param.key, vars),
      interpolateString(param.value ?? '', vars),
    );
  }

  // Merge collection headers + request headers (request headers override)
  const headers: Record<string, string> = {};
  for (const h of collection?.headers ?? []) {
    if (!h.enabled || !h.key) continue;
    headers[interpolateString(h.key, vars)] = interpolateString(h.value ?? '', vars);
  }
  for (const h of request.headers ?? []) {
    if (!h.enabled || !h.key) continue;
    headers[interpolateString(h.key, vars)] = interpolateString(h.value ?? '', vars);
  }

  const effectiveAuth = resolveEffectiveAuth(request, collection, workspace?.config);
  await applyAuth(effectiveAuth, vars, headers, urlObj.searchParams, fetchImpl);

  let method = request.protocol === 'graphql' ? 'POST' : request.method;
  let body: RequestInit['body'] = undefined;
  let bodyPreview: string | undefined = undefined;

  if (request.protocol === 'graphql') {
    if (!hasHeaderCaseInsensitive(headers, 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
    const query = interpolateString(request.graphql?.query ?? '', vars);
    let parsedVariables: unknown = undefined;
    if (request.graphql?.variables?.trim()) {
      const interpolatedVars = interpolateString(request.graphql.variables, vars);
      try {
        parsedVariables = JSON.parse(interpolatedVars);
      } catch {
        parsedVariables = interpolatedVars;
      }
    }
    const payload: Record<string, unknown> = { query };
    if (parsedVariables !== undefined) payload.variables = parsedVariables;
    if (request.graphql?.operationName) {
      payload.operationName = interpolateString(request.graphql.operationName, vars);
    }
    const jsonBody = JSON.stringify(payload);
    body = jsonBody;
    bodyPreview = jsonBody;
  } else if (method !== 'GET' && method !== 'HEAD' && request.body && request.body.type !== 'none') {
    const bodyCfg = request.body;
    if (bodyCfg.type === 'json') {
      if (!hasHeaderCaseInsensitive(headers, 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }
      const raw = interpolateString(bodyCfg.raw, vars);
      body = raw;
      bodyPreview = raw;
    } else if (bodyCfg.type === 'raw') {
      if (!hasHeaderCaseInsensitive(headers, 'content-type')) {
        headers['Content-Type'] = bodyCfg.contentType || 'text/plain';
      }
      const raw = interpolateString(bodyCfg.raw, vars);
      body = raw;
      bodyPreview = raw;
    } else if (bodyCfg.type === 'urlencoded') {
      if (!hasHeaderCaseInsensitive(headers, 'content-type')) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
      }
      const params = new URLSearchParams();
      for (const item of bodyCfg.items) {
        if (!item.enabled || !item.key) continue;
        params.append(interpolateString(item.key, vars), interpolateString(item.value ?? '', vars));
      }
      const encoded = params.toString();
      body = encoded;
      bodyPreview = encoded;
    } else if (bodyCfg.type === 'formdata') {
      const formData = new FormData();
      const previewParts: string[] = [];
      for (const item of bodyCfg.items) {
        if (!item.enabled || !item.key) continue;
        const fieldKey = interpolateString(item.key, vars);
        if (item.type === 'file' && item.filePath) {
          const resolvedFile = interpolateString(item.filePath, vars);
          const absFile = path.isAbsolute(resolvedFile)
            ? resolvedFile
            : path.resolve(process.cwd(), resolvedFile);
          const buffer = await fs.readFile(absFile);
          const blob = new Blob([buffer]);
          formData.append(fieldKey, blob, path.basename(absFile));
          previewParts.push(`${fieldKey}=<file:${path.basename(absFile)}>`);
        } else {
          const val = interpolateString(item.value ?? '', vars);
          formData.append(fieldKey, val);
          previewParts.push(`${fieldKey}=${val}`);
        }
      }
      body = formData;
      bodyPreview = previewParts.join('&');
    }
  }

  return {
    finalUrl: urlObj.toString(),
    method,
    headers,
    body,
    bodyPreview,
  };
}

async function executeHttpOrGraphql(
  request: RequestSpec,
  vars: Record<string, string>,
  envName: string,
  collection: CollectionConfig | undefined,
  workspace: WorkspaceSnapshot | undefined,
  options: RunRequestOptions,
  fetchImpl: typeof fetch,
): Promise<ExecutionResult> {
  const runId = crypto.randomUUID().slice(0, 12);
  const timestamp = new Date().toISOString();
  const timeoutMs = options.timeoutMs ?? 30000;

  let prepared: Awaited<ReturnType<typeof buildHttpRequestInit>>;
  try {
    prepared = await buildHttpRequestInit(request, vars, collection, workspace, fetchImpl);
  } catch (err) {
    return {
      id: runId,
      requestId: request.id,
      requestName: request.name,
      collection: request.collection,
      environment: envName,
      timestamp,
      protocol: request.protocol,
      request: {
        method: request.method,
        url: interpolateString(request.url, vars),
        headers: {},
      },
      response: {
        status: 0,
        statusText: 'Request Build Error',
        headers: {},
        cookies: [],
        body: '',
        bodySizeBytes: 0,
        durationMs: 0,
        isJson: false,
      },
      assertions: [],
      extracted: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();

  try {
    const res = await fetchImpl(prepared.finalUrl, {
      method: prepared.method,
      headers: prepared.headers,
      body: prepared.body,
      signal: controller.signal,
    });
    const rawBuffer = await res.arrayBuffer();
    const durationMs = Math.round((performance.now() - start) * 100) / 100;
    const bodyText = Buffer.from(rawBuffer).toString('utf8');

    const resHeaders: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      resHeaders[key] = value;
    });

    const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const rawSetCookies = typeof getSetCookie === 'function'
      ? getSetCookie.call(res.headers)
      : resHeaders['set-cookie']
        ? [resHeaders['set-cookie']]
        : [];
    const cookies = parseSetCookieHeaders(rawSetCookies);

    let isJson = false;
    try {
      if (bodyText.trim()) {
        JSON.parse(bodyText);
        isJson = true;
      }
    } catch {
      isJson = false;
    }

    return {
      id: runId,
      requestId: request.id,
      requestName: request.name,
      collection: request.collection,
      environment: envName,
      timestamp,
      protocol: request.protocol,
      request: {
        method: prepared.method,
        url: prepared.finalUrl,
        headers: prepared.headers,
        bodyPreview: prepared.bodyPreview,
      },
      response: {
        status: res.status,
        statusText: res.statusText,
        headers: resHeaders,
        cookies,
        body: bodyText,
        bodySizeBytes: rawBuffer.byteLength,
        durationMs,
        isJson,
      },
      assertions: [],
      extracted: [],
    };
  } catch (err) {
    const durationMs = Math.round((performance.now() - start) * 100) / 100;
    return {
      id: runId,
      requestId: request.id,
      requestName: request.name,
      collection: request.collection,
      environment: envName,
      timestamp,
      protocol: request.protocol,
      request: {
        method: prepared.method,
        url: prepared.finalUrl,
        headers: prepared.headers,
        bodyPreview: prepared.bodyPreview,
      },
      response: {
        status: 0,
        statusText: 'Network Error',
        headers: {},
        cookies: [],
        body: '',
        bodySizeBytes: 0,
        durationMs,
        isJson: false,
      },
      assertions: [],
      extracted: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runSseOnce(
  request: RequestSpec,
  vars: Record<string, string>,
  envName: string,
  collection: CollectionConfig | undefined,
  workspace: WorkspaceSnapshot | undefined,
  options: RunRequestOptions,
  fetchImpl: typeof fetch,
): Promise<ExecutionResult> {
  const runId = crypto.randomUUID().slice(0, 12);
  const timestamp = new Date().toISOString();
  const prepared = await buildHttpRequestInit(request, vars, collection, workspace, fetchImpl);
  prepared.headers['Accept'] = prepared.headers['Accept'] ?? 'text/event-stream';

  const captureMs = Math.min(options.timeoutMs ?? 2500, 5000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), captureMs);
  const start = performance.now();
  const chunks: string[] = [];
  let status = 0;
  let statusText = 'SSE Stream';
  const resHeaders: Record<string, string> = {};

  try {
    const res = await fetchImpl(prepared.finalUrl, {
      method: prepared.method,
      headers: prepared.headers,
      signal: controller.signal,
    });
    status = res.status;
    statusText = res.statusText;
    res.headers.forEach((v, k) => {
      resHeaders[k] = v;
    });

    if (res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(decoder.decode(value, { stream: true }));
      }
    }
  } catch (err) {
    if ((err as Error).name !== 'AbortError') {
      return {
        id: runId,
        requestId: request.id,
        requestName: request.name,
        collection: request.collection,
        environment: envName,
        timestamp,
        protocol: 'sse',
        request: { method: prepared.method, url: prepared.finalUrl, headers: prepared.headers },
        response: {
          status,
          statusText: 'SSE Error',
          headers: resHeaders,
          cookies: [],
          body: chunks.join(''),
          bodySizeBytes: Buffer.byteLength(chunks.join('')),
          durationMs: Math.round((performance.now() - start) * 100) / 100,
          isJson: false,
        },
        assertions: [],
        extracted: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
  } finally {
    clearTimeout(timer);
  }

  const body = chunks.join('');
  return {
    id: runId,
    requestId: request.id,
    requestName: request.name,
    collection: request.collection,
    environment: envName,
    timestamp,
    protocol: 'sse',
    request: { method: prepared.method, url: prepared.finalUrl, headers: prepared.headers },
    response: {
      status,
      statusText,
      headers: resHeaders,
      cookies: [],
      body,
      bodySizeBytes: Buffer.byteLength(body),
      durationMs: Math.round((performance.now() - start) * 100) / 100,
      isJson: false,
    },
    assertions: evaluateAssertions(request.assertions, {
      status,
      durationMs: performance.now() - start,
      headers: resHeaders,
      body,
      vars,
    }),
    extracted: [],
  };
}

async function runWebSocketOnce(
  request: RequestSpec,
  vars: Record<string, string>,
  envName: string,
  options: RunRequestOptions,
): Promise<ExecutionResult> {
  const runId = crypto.randomUUID().slice(0, 12);
  const timestamp = new Date().toISOString();
  const targetUrl = interpolateString(request.url, vars);
  const timeoutMs = Math.min(options.timeoutMs ?? 3000, 10000);
  const start = performance.now();

  const headers: Record<string, string> = {};
  for (const h of request.headers ?? []) {
    if (h.enabled && h.key) {
      headers[interpolateString(h.key, vars)] = interpolateString(h.value ?? '', vars);
    }
  }

  return new Promise<ExecutionResult>((resolve) => {
    const messages: string[] = [];
    let settled = false;
    const ws = new WebSocket(targetUrl, request.websocket?.protocols, { headers });

    const finish = (status: number, statusText: string, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      const body = messages.join('\n');
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      resolve({
        id: runId,
        requestId: request.id,
        requestName: request.name,
        collection: request.collection,
        environment: envName,
        timestamp,
        protocol: 'websocket',
        request: { method: 'WS', url: targetUrl, headers },
        response: {
          status,
          statusText,
          headers: {},
          cookies: [],
          body,
          bodySizeBytes: Buffer.byteLength(body),
          durationMs,
          isJson: false,
        },
        assertions: [],
        extracted: [],
        error,
      });
    };

    const timer = setTimeout(() => {
      finish(101, 'WebSocket Closed (Capture Timeout)');
    }, timeoutMs);

    ws.on('open', () => {
      const initial = request.websocket?.initialMessage;
      if (initial) {
        ws.send(interpolateString(initial, vars));
      }
    });

    ws.on('message', (data) => {
      messages.push(data.toString());
    });

    ws.on('error', (err) => {
      finish(0, 'WebSocket Error', err.message);
    });

    ws.on('close', () => {
      finish(101, 'WebSocket Closed');
    });
  });
}

export const GRAPHQL_INTROSPECTION_QUERY = `query IntrospectionQuery {
  __schema {
    queryType { name }
    mutationType { name }
    subscriptionType { name }
    types {
      kind
      name
      description
      fields(includeDeprecated: true) {
        name
        description
        args {
          name
          description
          type {
            kind
            name
            ofType { kind name ofType { kind name } }
          }
        }
        type {
          kind
          name
          ofType { kind name ofType { kind name } }
        }
      }
    }
  }
}`;

export async function introspectGraphQL(
  url: string,
  headers: Record<string, string> = {},
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify({ query: GRAPHQL_INTROSPECTION_QUERY }),
  });

  if (!res.ok) {
    throw new Error(`GraphQL introspection failed (${res.status} ${res.statusText})`);
  }
  return res.json();
}

function hasHeaderCaseInsensitive(headers: Record<string, string>, name: string): boolean {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === lower);
}
