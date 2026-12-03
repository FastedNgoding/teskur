import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import {
  diffResponses,
  interpolateString,
  introspectGraphQL,
  runRequest,
} from '../src/engine/index.js';
import type { RequestSpec, WorkspaceSnapshot } from '../src/types/index.js';

describe('Engine: variables, chaining, auth, 401 refresh, GraphQL, WebSocket, diff', () => {
  let server: http.Server;
  let wss: WebSocketServer;
  let baseUrl: string;
  let wsUrl: string;
  let currentValidToken = 'expired-token';
  let tempFile: string;

  beforeAll(async () => {
    tempFile = path.join(os.tmpdir(), `teskur-upload-${Date.now()}.txt`);
    await fs.writeFile(tempFile, 'hello-teskur-multipart', 'utf8');

    server = http.createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
      const bodyStr = Buffer.concat(chunks).toString('utf8');

      if (url.pathname === '/auth/login' && req.method === 'POST') {
        currentValidToken = 'fresh-jwt-999';
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Set-Cookie': 'sid=abc123; HttpOnly; Path=/',
        });
        res.end(JSON.stringify({ access_token: currentValidToken, user: { id: 42 } }));
        return;
      }

      if (url.pathname === '/auth/refresh' && req.method === 'POST') {
        currentValidToken = 'refreshed-jwt-777';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: currentValidToken }));
        return;
      }

      if (url.pathname === '/protected') {
        const auth = req.headers.authorization;
        if (auth !== `Bearer ${currentValidToken}`) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'token_expired' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, userId: 42, env: url.searchParams.get('env') ?? 'local' }));
        return;
      }

      if (url.pathname === '/upload' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            hasMultipart: (req.headers['content-type'] ?? '').includes('multipart/form-data'),
            containsFileContent: bodyStr.includes('hello-teskur-multipart'),
          }),
        );
        return;
      }

      if (url.pathname === '/graphql' && req.method === 'POST') {
        const parsed = JSON.parse(bodyStr) as { query: string; variables?: { id?: string } };
        if (parsed.query.includes('__schema')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: { __schema: { queryType: { name: 'Query' } } } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: { user: { id: parsed.variables?.id ?? '1', name: 'Ada' } } }));
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });

    wss = new WebSocketServer({ server, path: '/ws' });
    wss.on('connection', (socket) => {
      socket.on('message', (data) => {
        socket.send(`echo:${data.toString()}`);
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws`;
  });

  afterAll(async () => {
    await fs.unlink(tempFile).catch(() => {});
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('interpolates user variables and built-in dynamic tokens', () => {
    const out = interpolateString('{{BASE}}/items/{{$timestamp}}/{{MISSING}}', {
      BASE: 'https://api.test',
    });
    expect(out).toMatch(/^https:\/\/api\.test\/items\/\d+\/\{\{MISSING\}\}$/);
  });

  it('chains extracted variables and passes assertions', async () => {
    const runtimeVars: Record<string, string> = {};
    const ws: WorkspaceSnapshot = {
      rootDir: process.cwd(),
      config: { version: 1, name: 'test', defaultEnvironment: 'local' },
      collections: [
        {
          id: 'api',
          name: 'API',
          auth: { type: 'bearer', token: '{{TOKEN}}' },
        },
      ],
      requests: [],
      environments: [
        {
          name: 'local',
          shared: { BASE_URL: baseUrl },
          local: {},
          merged: { BASE_URL: baseUrl },
        },
      ],
    };

    const loginReq: RequestSpec = {
      id: 'login',
      name: 'Login',
      collection: 'api',
      protocol: 'http',
      method: 'POST',
      url: '{{BASE_URL}}/auth/login',
      auth: { type: 'none' },
      extract: [{ var: 'TOKEN', from: 'body', path: '$.access_token' }],
      assertions: [
        { type: 'status', op: 'eq', expected: 200 },
        { type: 'json', path: '$.user.id', op: 'eq', expected: 42 },
      ],
    };

    const loginRes = await runRequest(loginReq, { workspace: ws, runtimeVars });
    expect(loginRes.response.status).toBe(200);
    expect(loginRes.response.cookies[0]?.name).toBe('sid');
    expect(runtimeVars.TOKEN).toBe('fresh-jwt-999');
    expect(loginRes.assertions.every((a) => a.passed)).toBe(true);

    const protectedReq: RequestSpec = {
      id: 'me',
      name: 'Get Profile',
      collection: 'api',
      protocol: 'http',
      method: 'GET',
      url: '{{BASE_URL}}/protected',
      auth: { type: 'inherit' },
      assertions: [
        { type: 'status', op: 'eq', expected: 200 },
        { type: 'json', path: '$.ok', op: 'eq', expected: true },
      ],
    };

    const meRes = await runRequest(protectedReq, { workspace: ws, runtimeVars });
    expect(meRes.response.status).toBe(200);
    expect(meRes.assertions.every((a) => a.passed)).toBe(true);
  });

  it('automatically refreshes token on 401 and retries request once', async () => {
    currentValidToken = 'server-rotated-token';
    const runtimeVars: Record<string, string> = { TOKEN: 'stale-token' };

    const refreshReq: RequestSpec = {
      id: 'refresh-token',
      name: 'Refresh Token',
      collection: 'auth',
      protocol: 'http',
      method: 'POST',
      url: '{{BASE_URL}}/auth/refresh',
      auth: { type: 'none' },
      extract: [{ var: 'TOKEN', from: 'body', path: '$.access_token' }],
    };

    const protectedReq: RequestSpec = {
      id: 'protected',
      name: 'Protected',
      collection: 'auth',
      protocol: 'http',
      method: 'GET',
      url: '{{BASE_URL}}/protected',
      auth: { type: 'inherit' },
      assertions: [{ type: 'status', op: 'eq', expected: 200 }],
    };

    const ws: WorkspaceSnapshot = {
      rootDir: process.cwd(),
      config: { version: 1, name: 'test', defaultEnvironment: 'local' },
      collections: [
        {
          id: 'auth',
          name: 'Auth',
          auth: { type: 'bearer', token: '{{TOKEN}}' },
          on401: { enabled: true, retryOn401: true, refreshRequestId: 'refresh-token' },
        },
      ],
      requests: [refreshReq, protectedReq],
      environments: [
        {
          name: 'local',
          shared: { BASE_URL: baseUrl },
          local: {},
          merged: { BASE_URL: baseUrl },
        },
      ],
    };

    const res = await runRequest(protectedReq, { workspace: ws, runtimeVars });
    expect(res.refreshedAuth).toBe(true);
    expect(res.response.status).toBe(200);
    expect(runtimeVars.TOKEN).toBe('refreshed-jwt-777');
  });

  it('supports multipart/form-data file uploads', async () => {
    const uploadReq: RequestSpec = {
      id: 'upload',
      name: 'Upload File',
      collection: 'files',
      protocol: 'http',
      method: 'POST',
      url: `${baseUrl}/upload`,
      body: {
        type: 'formdata',
        items: [
          { key: 'label', value: 'avatar', enabled: true, type: 'text' },
          { key: 'file', value: '', enabled: true, type: 'file', filePath: tempFile },
        ],
      },
    };

    const res = await runRequest(uploadReq);
    expect(res.response.status).toBe(200);
    const parsed = JSON.parse(res.response.body) as {
      hasMultipart: boolean;
      containsFileContent: boolean;
    };
    expect(parsed.hasMultipart).toBe(true);
    expect(parsed.containsFileContent).toBe(true);
  });

  it('executes GraphQL queries and introspection', async () => {
    const gqlReq: RequestSpec = {
      id: 'gql-user',
      name: 'Get User GQL',
      collection: 'gql',
      protocol: 'graphql',
      method: 'POST',
      url: `${baseUrl}/graphql`,
      graphql: {
        query: 'query GetUser($id: ID!) { user(id: $id) { id name } }',
        variables: '{"id": "42"}',
      },
      assertions: [{ type: 'json', path: '$.data.user.name', op: 'eq', expected: 'Ada' }],
    };

    const res = await runRequest(gqlReq);
    expect(res.response.status).toBe(200);
    expect(res.assertions[0].passed).toBe(true);

    const schema = (await introspectGraphQL(`${baseUrl}/graphql`)) as {
      data: { __schema: { queryType: { name: string } } };
    };
    expect(schema.data.__schema.queryType.name).toBe('Query');
  });

  it('connects and exchanges WebSocket messages', async () => {
    const wsReq: RequestSpec = {
      id: 'ws-ping',
      name: 'WS Ping',
      collection: 'rt',
      protocol: 'websocket',
      method: 'GET',
      url: wsUrl,
      websocket: { initialMessage: 'hello-ws' },
    };

    const res = await runRequest(wsReq, { timeoutMs: 300 });
    expect(res.response.body).toContain('echo:hello-ws');
  });

  it('computes structural and line-by-line response diffs', async () => {
    currentValidToken = 'fresh-jwt-999';
    const baseReq: RequestSpec = {
      id: 'diff-check',
      name: 'Diff Check',
      collection: 'api',
      protocol: 'http',
      method: 'GET',
      url: `${baseUrl}/protected`,
      headers: [{ key: 'Authorization', value: 'Bearer fresh-jwt-999', enabled: true }],
    };

    const left = await runRequest({
      ...baseReq,
      params: [{ key: 'env', value: 'local', enabled: true }],
    });
    const right = await runRequest({
      ...baseReq,
      params: [{ key: 'env', value: 'staging', enabled: true }],
    });

    const diff = diffResponses(left, right);
    expect(diff.jsonDiffs.some((d) => d.path === '$.env' && d.left === 'local' && d.right === 'staging')).toBe(
      true,
    );
    expect(diff.lineDiff.some((l) => l.type === 'added' && l.text.includes('staging'))).toBe(true);
  });
});
