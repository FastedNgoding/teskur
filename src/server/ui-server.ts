import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chokidar from 'chokidar';
import WebSocket, { WebSocketServer } from 'ws';
import {
  diffResponses,
  interpolateString,
  introspectGraphQL,
  mergeVariableScopes,
  runRequest,
} from '../engine/index.js';
import {
  exportEnvironmentToPostman,
  exportToPostmanCollection,
  importFromOpenApi,
  importFromPostmanCollection,
  importFromPostmanEnvironment,
  parseCurl,
  toCurl,
} from '../interop/index.js';
import {
  SecretGuardError,
  clearHistory,
  deleteCollection,
  deleteRequest,
  getHistoryEntry,
  getTeskurDir,
  initWorkspace,
  listHistory,
  loadWorkspace,
  maskSecretValue,
  saveCollection,
  saveEnvironment,
  saveRequest,
  saveWorkspaceConfig,
  workspaceExists,
} from '../storage/index.js';
import {
  CollectionConfigSchema,
  RequestSpecSchema,
  WorkspaceConfigSchema,
  type RequestSpec,
} from '../types/index.js';
import { startOnlineTunnel, type ActiveTunnel, type TunnelProvider } from './tunnel.js';

export type ShareAccessMode = 'readonly' | 'collaborative';

export interface UiServerOptions {
  port?: number;
  host?: string;
  share?: boolean;
  tunnelProvider?: TunnelProvider;
  shareMode?: ShareAccessMode;
  shareToken?: string;
  webDistDir?: string;
}

export interface ShareStatus {
  active: boolean;
  provider: string | null;
  publicUrl: string | null;
  shareUrl: string | null;
  token: string;
  mode: ShareAccessMode;
  lanUrls: string[];
  error: string | null;
}

export interface RunningUiServer {
  server: http.Server;
  port: number;
  host: string;
  localUrl: string;
  lanUrls: string[];
  publicUrl: string | null;
  shareUrl: string | null;
  shareToken: string;
  tunnelProvider: string | null;
  shareError: string | null;
  stop: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function getLanAddresses(port: number): string[] {
  const nets = os.networkInterfaces();
  const urls: string[] = [];
  for (const ifaceList of Object.values(nets)) {
    for (const iface of ifaceList ?? []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        urls.push(`http://${iface.address}:${port}`);
      }
    }
  }
  return urls;
}

function defaultWebDistDir(): string {
  const currentFile = fileURLToPath(import.meta.url);
  const currentDir = path.dirname(currentFile);
  return path.resolve(currentDir, '../web');
}

async function resolveWebDistDir(explicit?: string): Promise<string | null> {
  const currentFile = fileURLToPath(import.meta.url);
  const currentDir = path.dirname(currentFile);
  const candidates = [
    explicit,
    path.resolve(currentDir, 'web'),
    path.resolve(currentDir, '../web'),
    path.resolve(currentDir, '../../dist/web'),
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    try {
      await fs.access(path.join(dir, 'index.html'));
      return dir;
    } catch {
      // continue
    }
  }
  return null;
}

async function readJsonBody<T = Record<string, unknown>>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isLocalOwnerRequest(req: http.IncomingMessage): boolean {
  const addr = req.socket.remoteAddress ?? '';
  const isLoopback = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  if (!isLoopback) return false;

  if (
    req.headers['x-forwarded-for'] ||
    req.headers['cf-connecting-ip'] ||
    req.headers['cf-ray'] ||
    req.headers['x-real-ip']
  ) {
    return false;
  }

  const hostHeader = (req.headers.host ?? '').toLowerCase();
  return (
    hostHeader.startsWith('localhost') ||
    hostHeader.startsWith('127.0.0.1') ||
    hostHeader.startsWith('[::1]')
  );
}

function renderShareAuthGateHtml(hasError = false): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>teskur — Shared Session Access</title>
  <style>
    body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:#090a0e; color:#f1f5f9; display:flex; align-items:center; justify-content:center; min-height:100vh; }
    .card { width:100%; max-width:380px; background:#101218; border:1px solid #1f232e; border-radius:16px; padding:24px; box-shadow:0 20px 50px rgba(0,0,0,0.5); }
    h1 { margin:0 0 6px; font-size:16px; font-weight:600; }
    p { margin:0 0 16px; font-size:13px; color:#94a3b8; line-height:1.5; }
    input { width:100%; box-sizing:border-box; padding:9px 12px; border-radius:10px; border:1px solid #2d3342; background:#0b0d12; color:#f1f5f9; font-family:monospace; font-size:13px; margin-bottom:12px; }
    button { width:100%; padding:9px 14px; border-radius:10px; border:none; background:#6366f1; color:white; font-weight:600; font-size:13px; cursor:pointer; }
    button:hover { background:#818cf8; }
    .err { color:#fb7185; font-size:12px; margin-bottom:10px; }
  </style>
</head>
<body>
  <form class="card" method="GET" action="/">
    <h1>teskur Shared Workspace</h1>
    <p>Enter the share access token provided by the host to join this live session.</p>
    ${hasError ? '<div class="err">Invalid share token. Please check and try again.</div>' : ''}
    <input name="share" placeholder="Paste share token..." autofocus required />
    <button type="submit">Join Session</button>
  </form>
</body>
</html>`;
}

export async function startUiServer(
  rootDir: string,
  options: UiServerOptions = {},
): Promise<RunningUiServer> {
  if (!(await workspaceExists(rootDir))) {
    await initWorkspace(rootDir);
  }

  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4020;
  const webDir = await resolveWebDistDir(options.webDistDir);

  const runtimeVarsByEnv = new Map<string, Record<string, string>>();
  const sseClients = new Set<http.ServerResponse>();

  let activeTunnel: ActiveTunnel | null = null;
  const shareState: {
    active: boolean;
    provider: string | null;
    publicUrl: string | null;
    token: string;
    mode: ShareAccessMode;
    error: string | null;
  } = {
    active: false,
    provider: null,
    publicUrl: null,
    token: options.shareToken || `tk_${crypto.randomBytes(8).toString('hex')}`,
    mode: options.shareMode ?? 'readonly',
    error: null,
  };

  const getShareUrl = () =>
    shareState.publicUrl
      ? `${shareState.publicUrl}/?share=${encodeURIComponent(shareState.token)}`
      : null;

  const startTunnelSession = async (
    actualPort: number,
    provider: TunnelProvider = 'auto',
    mode?: ShareAccessMode,
  ): Promise<ShareStatus> => {
    if (mode) shareState.mode = mode;
    if (activeTunnel) {
      await activeTunnel.stop();
      activeTunnel = null;
    }
    shareState.error = null;
    try {
      const tunnel = await startOnlineTunnel(actualPort, provider);
      activeTunnel = tunnel;
      shareState.active = true;
      shareState.provider = tunnel.provider;
      shareState.publicUrl = tunnel.url;
    } catch (err) {
      shareState.active = false;
      shareState.provider = null;
      shareState.publicUrl = null;
      shareState.error = err instanceof Error ? err.message : String(err);
      throw err;
    }
    return buildShareStatus(actualPort);
  };

  const stopTunnelSession = async (actualPort: number): Promise<ShareStatus> => {
    if (activeTunnel) {
      await activeTunnel.stop();
      activeTunnel = null;
    }
    shareState.active = false;
    shareState.provider = null;
    shareState.publicUrl = null;
    shareState.error = null;
    return buildShareStatus(actualPort);
  };

  const buildShareStatus = (actualPort: number): ShareStatus => ({
    active: shareState.active,
    provider: shareState.provider,
    publicUrl: shareState.publicUrl,
    shareUrl: getShareUrl(),
    token: shareState.token,
    mode: shareState.mode,
    lanUrls: getLanAddresses(actualPort),
    error: shareState.error,
  });

  const broadcastWorkspaceEvent = (event: string, payload: unknown = {}) => {
    const line = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of sseClients) {
      client.write(line);
    }
  };

  const watcher = chokidar.watch(getTeskurDir(rootDir), {
    ignored: /history/,
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 40 },
  });
  watcher.on('all', (eventName, filePath) => {
    broadcastWorkspaceEvent('workspace-changed', {
      event: eventName,
      file: path.relative(rootDir, filePath),
      at: new Date().toISOString(),
    });
  });

  const isAuthorizedRemote = (req: http.IncomingMessage, parsedUrl: URL): boolean => {
    if (isLocalOwnerRequest(req)) return true;
    const queryTok = parsedUrl.searchParams.get('share');
    const headerTok = req.headers['x-teskur-share'];
    const cookies = parseCookies(req.headers.cookie);
    const provided =
      queryTok || (Array.isArray(headerTok) ? headerTok[0] : headerTok) || cookies.teskur_share;
    return Boolean(provided && provided === shareState.token);
  };

  const isMutatingEndpoint = (method: string, pathname: string): boolean => {
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
    // Running requests & viewing diff/introspect is allowed; mutating workspace files is guarded
    if (pathname === '/api/run' || pathname === '/api/graphql/introspect' || pathname === '/api/export/curl') {
      return false;
    }
    return true;
  };

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Teskur-Share');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const pathname = parsedUrl.pathname;
    const method = (req.method ?? 'GET').toUpperCase();
    const isOwner = isLocalOwnerRequest(req);
    const addr = server.address() as AddressInfo | null;
    const activePort = addr?.port ?? port;

    // Handle initial ?share=<token> exchange cleanly with HttpOnly session cookie
    const queryShareToken = parsedUrl.searchParams.get('share');
    if (!isOwner && queryShareToken) {
      if (queryShareToken === shareState.token) {
        res.writeHead(302, {
          'Set-Cookie': `teskur_share=${encodeURIComponent(shareState.token)}; Path=/; HttpOnly; SameSite=Lax`,
          Location: pathname === '/' ? '/' : pathname,
        });
        res.end();
        return;
      }
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderShareAuthGateHtml(true));
      return;
    }

    if (!isOwner && !isAuthorizedRemote(req, parsedUrl)) {
      if (pathname.startsWith('/api/')) {
        sendJson(res, 401, { error: 'Share token required' });
      } else {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderShareAuthGateHtml(false));
      }
      return;
    }

    if (!isOwner && shareState.mode === 'readonly' && isMutatingEndpoint(method, pathname)) {
      sendJson(res, 403, {
        error: 'Session is in read-only share mode. Ask the host to enable collaborative edits.',
      });
      return;
    }

    try {
      // Online Share control endpoints (owner-only for mutating/token inspection)
      if (method === 'GET' && pathname === '/api/share') {
        if (!isOwner) {
          sendJson(res, 200, {
            active: shareState.active,
            provider: shareState.provider,
            publicUrl: shareState.publicUrl,
            mode: shareState.mode,
            isRemoteViewer: true,
          });
          return;
        }
        sendJson(res, 200, { ...buildShareStatus(activePort), isRemoteViewer: false });
        return;
      }

      if (method === 'POST' && pathname === '/api/share/start') {
        if (!isOwner) {
          sendJson(res, 403, { error: 'Only the local host can manage online sharing' });
          return;
        }
        const body = await readJsonBody<{ provider?: TunnelProvider; mode?: ShareAccessMode }>(req);
        const status = await startTunnelSession(
          activePort,
          body.provider ?? 'auto',
          body.mode ?? shareState.mode,
        );
        sendJson(res, 200, status);
        return;
      }

      if (method === 'POST' && pathname === '/api/share/stop') {
        if (!isOwner) {
          sendJson(res, 403, { error: 'Only the local host can stop online sharing' });
          return;
        }
        const status = await stopTunnelSession(activePort);
        sendJson(res, 200, status);
        return;
      }

      if (method === 'PATCH' && pathname === '/api/share') {
        if (!isOwner) {
          sendJson(res, 403, { error: 'Only the local host can update share settings' });
          return;
        }
        const body = await readJsonBody<{ mode?: ShareAccessMode; regenerateToken?: boolean }>(req);
        if (body.mode) shareState.mode = body.mode;
        if (body.regenerateToken) {
          shareState.token = `tk_${crypto.randomBytes(8).toString('hex')}`;
        }
        sendJson(res, 200, buildShareStatus(activePort));
        return;
      }

      // Live workspace SSE stream
      if (method === 'GET' && pathname === '/api/workspace/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        sseClients.add(res);
        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }

      // Live target SSE proxy
      if (method === 'GET' && pathname === '/api/sse-proxy') {
        const targetRaw = parsedUrl.searchParams.get('url');
        const envName = parsedUrl.searchParams.get('env') ?? 'local';
        if (!targetRaw) {
          sendJson(res, 400, { error: 'Missing ?url= query parameter' });
          return;
        }
        const ws = await loadWorkspace(rootDir);
        const envData = ws.environments.find((e) => e.name === envName);
        const vars = mergeVariableScopes(envData?.merged, runtimeVarsByEnv.get(envName));
        const targetUrl = interpolateString(targetRaw, vars);

        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });

        const controller = new AbortController();
        req.on('close', () => controller.abort());

        try {
          const upstream = await fetch(targetUrl, {
            headers: { Accept: 'text/event-stream' },
            signal: controller.signal,
          });
          if (!upstream.body) {
            res.write(
              `event: error\ndata: ${JSON.stringify({ message: 'No response stream' })}\n\n`,
            );
            res.end();
            return;
          }
          const reader = upstream.body.getReader();
          const decoder = new TextDecoder();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(decoder.decode(value, { stream: true }));
          }
          res.end();
        } catch (err) {
          if ((err as Error).name !== 'AbortError') {
            res.write(
              `event: error\ndata: ${JSON.stringify({ message: (err as Error).message })}\n\n`,
            );
          }
          res.end();
        }
        return;
      }

      if (method === 'GET' && pathname === '/api/workspace') {
        const snapshot = await loadWorkspace(rootDir);
        // Mask .local.yaml secrets for remote tunnel viewers
        const environments = isOwner
          ? snapshot.environments
          : snapshot.environments.map((env) => {
              const maskedLocal: Record<string, string> = {};
              for (const [k, v] of Object.entries(env.local)) {
                maskedLocal[k] = maskSecretValue(v);
              }
              return {
                name: env.name,
                shared: env.shared,
                local: maskedLocal,
                merged: { ...env.shared, ...maskedLocal },
              };
            });

        sendJson(res, 200, {
          ...snapshot,
          environments,
          serverInfo: {
            port: activePort,
            shareMode: shareState.active,
            shareAccessMode: shareState.mode,
            isRemoteViewer: !isOwner,
            publicUrl: shareState.publicUrl,
            shareUrl: isOwner ? getShareUrl() : null,
            tunnelProvider: shareState.provider,
            lanUrls: isOwner ? getLanAddresses(activePort) : [],
            runtimeVars: isOwner ? Object.fromEntries(runtimeVarsByEnv.entries()) : {},
          },
        });
        return;
      }

      if (method === 'PUT' && pathname === '/api/workspace/config') {
        const body = await readJsonBody(req);
        const parsed = WorkspaceConfigSchema.parse(body);
        await saveWorkspaceConfig(rootDir, parsed);
        sendJson(res, 200, parsed);
        return;
      }

      if (method === 'POST' && pathname === '/api/collections') {
        const body = await readJsonBody(req);
        const parsed = CollectionConfigSchema.parse(body);
        const saved = await saveCollection(rootDir, parsed);
        sendJson(res, 200, saved);
        return;
      }

      if (method === 'DELETE' && pathname.startsWith('/api/collections/')) {
        const colId = decodeURIComponent(pathname.replace('/api/collections/', ''));
        const ok = await deleteCollection(rootDir, colId);
        sendJson(res, 200, { ok });
        return;
      }

      if (method === 'POST' && pathname === '/api/requests') {
        const body = await readJsonBody(req);
        const parsed = RequestSpecSchema.parse(body);
        const saved = await saveRequest(rootDir, parsed);
        sendJson(res, 200, saved);
        return;
      }

      if (method === 'DELETE' && pathname.startsWith('/api/requests/')) {
        const rest = pathname.replace('/api/requests/', '').split('/');
        const [colId, reqId] = rest.map(decodeURIComponent);
        if (!colId || !reqId) {
          sendJson(res, 400, { error: 'Expected /api/requests/:collection/:id' });
          return;
        }
        const ok = await deleteRequest(rootDir, colId, reqId);
        sendJson(res, 200, { ok });
        return;
      }

      if (method === 'PUT' && pathname.startsWith('/api/environments/')) {
        const envName = decodeURIComponent(pathname.replace('/api/environments/', ''));
        const body = await readJsonBody<{
          scope: 'shared' | 'local';
          variables: Record<string, string>;
          allowSecretsInShared?: boolean;
        }>(req);
        try {
          await saveEnvironment(rootDir, envName, body.scope, body.variables, {
            allowSecretsInShared: body.allowSecretsInShared,
          });
          sendJson(res, 200, { ok: true });
        } catch (err) {
          if (err instanceof SecretGuardError) {
            sendJson(res, 422, { error: err.message, findings: err.findings });
            return;
          }
          throw err;
        }
        return;
      }

      if (method === 'POST' && pathname === '/api/run') {
        const body = await readJsonBody<{
          request: RequestSpec;
          environment?: string;
          runtimeVars?: Record<string, string>;
          saveHistory?: boolean;
        }>(req);

        const ws = await loadWorkspace(rootDir);
        const envName = body.environment ?? ws.config.defaultEnvironment ?? 'local';
        const sessionVars = runtimeVarsByEnv.get(envName) ?? {};
        const mergedRuntime = { ...sessionVars, ...(body.runtimeVars ?? {}) };
        const reqSpec = RequestSpecSchema.parse(body.request);

        const result = await runRequest(reqSpec, {
          environment: envName,
          runtimeVars: mergedRuntime,
          workspace: ws,
          rootDir,
          saveHistory: body.saveHistory !== false,
        });

        runtimeVarsByEnv.set(envName, mergedRuntime);
        sendJson(res, 200, {
          result,
          runtimeVars: isOwner ? mergedRuntime : {},
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/graphql/introspect') {
        const body = await readJsonBody<{
          url: string;
          headers?: Record<string, string>;
          environment?: string;
        }>(req);
        const ws = await loadWorkspace(rootDir);
        const envName = body.environment ?? ws.config.defaultEnvironment ?? 'local';
        const envData = ws.environments.find((e) => e.name === envName);
        const vars = mergeVariableScopes(envData?.merged, runtimeVarsByEnv.get(envName));
        const targetUrl = interpolateString(body.url, vars);
        const interpolatedHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(body.headers ?? {})) {
          interpolatedHeaders[interpolateString(k, vars)] = interpolateString(v, vars);
        }
        const schema = await introspectGraphQL(targetUrl, interpolatedHeaders);
        sendJson(res, 200, schema);
        return;
      }

      if (method === 'GET' && pathname === '/api/history') {
        const requestId = parsedUrl.searchParams.get('requestId') ?? undefined;
        const environment = parsedUrl.searchParams.get('environment') ?? undefined;
        const limitParam = parsedUrl.searchParams.get('limit');
        const limit = limitParam ? Number.parseInt(limitParam, 10) : 100;
        const items = await listHistory(rootDir, { requestId, environment, limit });
        sendJson(res, 200, { items });
        return;
      }

      if (method === 'DELETE' && pathname === '/api/history') {
        await clearHistory(rootDir);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'GET' && pathname === '/api/diff') {
        const leftId = parsedUrl.searchParams.get('left');
        const rightId = parsedUrl.searchParams.get('right');
        if (!leftId || !rightId) {
          sendJson(res, 400, { error: 'Expected ?left=<id>&right=<id>' });
          return;
        }
        const [left, right] = await Promise.all([
          getHistoryEntry(rootDir, leftId),
          getHistoryEntry(rootDir, rightId),
        ]);
        if (!left || !right) {
          sendJson(res, 404, { error: 'History entry not found' });
          return;
        }
        sendJson(res, 200, diffResponses(left, right));
        return;
      }

      if (method === 'POST' && pathname === '/api/import/postman') {
        const body = await readJsonBody<{ content: unknown; kind?: 'collection' | 'environment' }>(
          req,
        );
        if (body.kind === 'environment') {
          const parsed = importFromPostmanEnvironment(body.content);
          await saveEnvironment(rootDir, parsed.name, 'shared', parsed.shared, {
            allowSecretsInShared: true,
          });
          if (Object.keys(parsed.local).length > 0) {
            await saveEnvironment(rootDir, parsed.name, 'local', parsed.local);
          }
          sendJson(res, 200, { importedEnv: parsed.name });
          return;
        }
        const parsed = importFromPostmanCollection(body.content);
        for (const col of parsed.collections) await saveCollection(rootDir, col);
        for (const r of parsed.requests) await saveRequest(rootDir, r);
        sendJson(res, 200, {
          collectionsCount: parsed.collections.length,
          requestsCount: parsed.requests.length,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/import/openapi') {
        const body = await readJsonBody<{ content: string }>(req);
        const parsed = importFromOpenApi(body.content);
        for (const col of parsed.collections) await saveCollection(rootDir, col);
        for (const r of parsed.requests) await saveRequest(rootDir, r);
        sendJson(res, 200, {
          baseUrl: parsed.baseUrl,
          collectionsCount: parsed.collections.length,
          requestsCount: parsed.requests.length,
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/import/curl') {
        const body = await readJsonBody<{ command: string; collection?: string; name?: string }>(
          req,
        );
        const reqSpec = parseCurl(body.command, {
          collection: body.collection,
          name: body.name,
        });
        sendJson(res, 200, { request: reqSpec });
        return;
      }

      if (method === 'GET' && pathname === '/api/export/postman') {
        const ws = await loadWorkspace(rootDir);
        const collectionId = parsedUrl.searchParams.get('collection') ?? undefined;
        const envName = parsedUrl.searchParams.get('env');
        if (envName) {
          const env = ws.environments.find((e) => e.name === envName);
          if (!env) {
            sendJson(res, 404, { error: `Environment "${envName}" not found` });
            return;
          }
          sendJson(res, 200, exportEnvironmentToPostman(env));
          return;
        }
        sendJson(res, 200, exportToPostmanCollection(ws, { collectionId }));
        return;
      }

      if (method === 'POST' && pathname === '/api/export/curl') {
        const body = await readJsonBody<{
          request: RequestSpec;
          environment?: string;
          resolveVars?: boolean;
        }>(req);
        const ws = await loadWorkspace(rootDir);
        const envName = body.environment ?? ws.config.defaultEnvironment ?? 'local';
        const envData = ws.environments.find((e) => e.name === envName);
        const vars =
          body.resolveVars && isOwner
            ? mergeVariableScopes(envData?.merged, runtimeVarsByEnv.get(envName))
            : {};
        sendJson(res, 200, { curl: toCurl(body.request, vars) });
        return;
      }

      // Serve static Web UI
      if (webDir) {
        const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
        let filePath = path.join(webDir, safePath);
        try {
          const stat = await fs.stat(filePath);
          if (stat.isDirectory()) {
            filePath = path.join(webDir, 'index.html');
          }
        } catch {
          filePath = path.join(webDir, 'index.html');
        }
        const ext = path.extname(filePath);
        const content = await fs.readFile(filePath);
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
        res.end(content);
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><html><body style="font-family:system-ui;padding:2rem"><h1>teskur API server running</h1><p>Web UI build not found at <code>${defaultWebDistDir()}</code>. Run <code>npm run build:web</code> first.</p></body></html>`,
      );
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // WebSocket live proxy for WebSocket tester in Web UI
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', async (req, socket, head) => {
    const parsedUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    if (parsedUrl.pathname !== '/ws-proxy') {
      socket.destroy();
      return;
    }

    if (!isAuthorizedRemote(req, parsedUrl)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    const rawTarget = parsedUrl.searchParams.get('target');
    const envName = parsedUrl.searchParams.get('env') ?? 'local';
    if (!rawTarget) {
      socket.destroy();
      return;
    }

    const wsSnapshot = await loadWorkspace(rootDir);
    const envData = wsSnapshot.environments.find((e) => e.name === envName);
    const vars = mergeVariableScopes(envData?.merged, runtimeVarsByEnv.get(envName));
    const targetUrl = interpolateString(rawTarget, vars);

    wss.handleUpgrade(req, socket, head, (clientWs) => {
      const upstream = new WebSocket(targetUrl);

      upstream.on('open', () => {
        clientWs.send(JSON.stringify({ type: 'system', event: 'open', url: targetUrl }));
      });
      upstream.on('message', (data) => {
        clientWs.send(
          JSON.stringify({
            type: 'message',
            direction: 'in',
            payload: data.toString(),
            at: new Date().toISOString(),
          }),
        );
      });
      upstream.on('error', (err) => {
        clientWs.send(JSON.stringify({ type: 'error', message: err.message }));
      });
      upstream.on('close', (code, reason) => {
        clientWs.send(
          JSON.stringify({ type: 'system', event: 'close', code, reason: reason.toString() }),
        );
        clientWs.close();
      });

      clientWs.on('message', (msg) => {
        if (upstream.readyState === WebSocket.OPEN) {
          upstream.send(msg.toString());
        }
      });
      clientWs.on('close', () => {
        try {
          upstream.close();
        } catch {
          // ignore
        }
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const actualPort = addr.port;

  if (options.share) {
    try {
      await startTunnelSession(actualPort, options.tunnelProvider ?? 'auto', options.shareMode);
    } catch {
      // shareState.error holds the diagnostic message so UI & CLI can report cleanly
    }
  }

  return {
    server,
    port: actualPort,
    host,
    localUrl: `http://127.0.0.1:${actualPort}`,
    lanUrls: getLanAddresses(actualPort),
    publicUrl: shareState.publicUrl,
    shareUrl: getShareUrl(),
    shareToken: shareState.token,
    tunnelProvider: shareState.provider,
    shareError: shareState.error,
    stop: async () => {
      await stopTunnelSession(actualPort);
      await watcher.close();
      for (const client of sseClients) client.end();
      sseClients.clear();
      wss.close();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
