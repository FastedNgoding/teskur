import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { RequestSpec, SavedExample } from '../types/index.js';
import { loadWorkspace } from '../storage/index.js';

export interface MockRoute {
  requestId: string;
  requestName: string;
  method: string;
  pattern: string;
  regex: RegExp;
  paramNames: string[];
  examples: SavedExample[];
}

export interface MockServerOptions {
  port?: number;
  host?: string;
  collection?: string;
  defaultStatus?: number;
  onRequestLog?: (entry: { method: string; path: string; status: number; requestId?: string }) => void;
}

export interface RunningMockServer {
  server: http.Server;
  port: number;
  host: string;
  url: string;
  routes: MockRoute[];
  stop: () => Promise<void>;
}

export function extractMockPathPattern(rawUrl: string): string {
  let cleaned = rawUrl.trim();
  // Strip leading {{BASE_URL}} or similar root var
  cleaned = cleaned.replace(/^\{\{[^}]+\}\}/, '');

  // Strip scheme + authority if present
  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const u = new URL(cleaned);
      cleaned = u.pathname;
    } catch {
      cleaned = cleaned.replace(/^https?:\/\/[^/]+/i, '');
    }
  }

  // Strip query string
  const qIdx = cleaned.indexOf('?');
  if (qIdx !== -1) cleaned = cleaned.slice(0, qIdx);

  if (!cleaned.startsWith('/')) cleaned = `/${cleaned}`;
  // Convert {{param}} or {param} to :param
  cleaned = cleaned.replace(/\{\{([^}]+)\}\}/g, ':$1').replace(/\{([^}]+)\}/g, ':$1');
  return cleaned.replace(/\/+/g, '/') || '/';
}

function compilePathRegex(pattern: string): { regex: RegExp; paramNames: string[] } {
  const paramNames: string[] = [];
  const escaped = pattern
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        paramNames.push(segment.slice(1));
        return '([^/]+)';
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return {
    regex: new RegExp(`^${escaped}/?$`),
    paramNames,
  };
}

export function buildMockRoutes(requests: RequestSpec[], collectionFilter?: string): MockRoute[] {
  const routes: MockRoute[] = [];
  for (const req of requests) {
    if (collectionFilter && req.collection !== collectionFilter) continue;
    if (req.protocol !== 'http' && req.protocol !== 'graphql') continue;
    if (!req.examples || req.examples.length === 0) continue;

    const pattern = extractMockPathPattern(req.url);
    const { regex, paramNames } = compilePathRegex(pattern);
    routes.push({
      requestId: req.id,
      requestName: req.name,
      method: req.protocol === 'graphql' ? 'POST' : req.method.toUpperCase(),
      pattern,
      regex,
      paramNames,
      examples: req.examples,
    });
  }
  return routes;
}

function pickExample(
  examples: SavedExample[],
  opts: { requestedStatus?: number; requestedExampleId?: string; defaultStatus?: number },
): SavedExample {
  if (opts.requestedExampleId) {
    const byId = examples.find(
      (e) => e.id === opts.requestedExampleId || e.name === opts.requestedExampleId,
    );
    if (byId) return byId;
  }
  const targetStatus = opts.requestedStatus ?? opts.defaultStatus;
  if (targetStatus !== undefined) {
    const byStatus = examples.find((e) => e.status === targetStatus);
    if (byStatus) return byStatus;
  }
  return examples.find((e) => e.status >= 200 && e.status < 300) ?? examples[0];
}

export async function startMockServer(
  rootDir: string,
  options: MockServerOptions = {},
): Promise<RunningMockServer> {
  const workspace = await loadWorkspace(rootDir);
  const routes = buildMockRoutes(workspace.requests, options.collection);
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 4010;

  const server = http.createServer((req, res) => {
    // CORS preflight support
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const reqPath = reqUrl.pathname;
    const reqMethod = (req.method ?? 'GET').toUpperCase();

    if (reqPath === '/__teskur_mock/routes') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify(
          routes.map((r) => ({
            requestId: r.requestId,
            requestName: r.requestName,
            method: r.method,
            pattern: r.pattern,
            statuses: r.examples.map((e) => ({ id: e.id, name: e.name, status: e.status })),
          })),
          null,
          2,
        ),
      );
      return;
    }

    const matchedRoute = routes.find((r) => r.method === reqMethod && r.regex.test(reqPath));
    if (!matchedRoute) {
      options.onRequestLog?.({ method: reqMethod, path: reqPath, status: 404 });
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: 'Mock route not found',
          method: reqMethod,
          path: reqPath,
          hint: 'Inspect GET /__teskur_mock/routes for active mock endpoints.',
        }),
      );
      return;
    }

    const statusHeader = req.headers['x-mock-status'];
    const statusQuery = reqUrl.searchParams.get('_mockStatus');
    const rawStatus = statusQuery ?? (Array.isArray(statusHeader) ? statusHeader[0] : statusHeader);
    const requestedStatus = rawStatus ? Number.parseInt(rawStatus, 10) : undefined;

    const exampleHeader = req.headers['x-mock-example'];
    const exampleQuery = reqUrl.searchParams.get('_mockExample');
    const requestedExampleId =
      exampleQuery ?? (Array.isArray(exampleHeader) ? exampleHeader[0] : exampleHeader);

    const example = pickExample(matchedRoute.examples, {
      requestedStatus: Number.isNaN(requestedStatus) ? undefined : requestedStatus,
      requestedExampleId,
      defaultStatus: options.defaultStatus,
    });

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(example.headers ?? {}),
      'X-Teskur-Mock': matchedRoute.requestId,
      'X-Teskur-Example': example.id,
    };

    options.onRequestLog?.({
      method: reqMethod,
      path: reqPath,
      status: example.status,
      requestId: matchedRoute.requestId,
    });

    res.writeHead(example.status, example.statusText, headers);
    res.end(example.body ?? '');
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
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;

  return {
    server,
    port: actualPort,
    host,
    url: `http://${displayHost}:${actualPort}`,
    routes,
    stop: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
