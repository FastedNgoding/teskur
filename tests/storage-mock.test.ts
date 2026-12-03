import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startMockServer, startUiServer } from '../src/server/index.js';
import {
  SecretGuardError,
  initWorkspace,
  loadWorkspace,
  saveEnvironment,
  saveRequest,
} from '../src/storage/index.js';

describe('Storage, Secret Guard, Mock Server, and UI Server', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'teskur-ws-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('initializes .teskur/ workspace and enforces Secret Guard on shared envs', async () => {
    const ws = await initWorkspace(tmpDir, { name: 'acme-api' });
    expect(ws.config.name).toBe('acme-api');
    expect(ws.requests.length).toBeGreaterThanOrEqual(1);

    await expect(
      saveEnvironment(tmpDir, 'staging', 'shared', {
        BASE_URL: 'https://staging.acme.dev',
        STRIPE_API_KEY: 'sk_live_1234567890abcdef',
      }),
    ).rejects.toThrow(SecretGuardError);

    // Secrets in .local.yaml are allowed
    await saveEnvironment(tmpDir, 'staging', 'local', {
      STRIPE_API_KEY: 'sk_live_1234567890abcdef',
    });

    const reloaded = await loadWorkspace(tmpDir);
    const staging = reloaded.environments.find((e) => e.name === 'staging');
    expect(staging?.local.STRIPE_API_KEY).toBe('sk_live_1234567890abcdef');
    expect(staging?.shared.STRIPE_API_KEY).toBeUndefined();
  });

  it('recovers gracefully when YAML files contain null bytes or non-object content', async () => {
    await initWorkspace(tmpDir, { name: 'corrupt-test' });
    const colYamlPath = path.join(tmpDir, '.teskur', 'collections', 'core', 'collection.yaml');
    await fs.writeFile(colYamlPath, Buffer.alloc(82, 0));

    const envYamlPath = path.join(tmpDir, '.teskur', 'environments', 'local.local.yaml');
    await fs.writeFile(envYamlPath, 'just-a-plain-string', 'utf8');

    const loaded = await initWorkspace(tmpDir);
    expect(loaded.collections.some((c) => c.id === 'core')).toBe(true);
    expect(loaded.environments.some((e) => e.name === 'local')).toBe(true);
  });

  it('serves saved 200/401/422 examples from teskur mock server', async () => {
    await initWorkspace(tmpDir);
    await saveRequest(tmpDir, {
      id: 'get-user',
      name: 'Get User',
      collection: 'core',
      protocol: 'http',
      method: 'GET',
      url: '{{BASE_URL}}/users/{{id}}',
      examples: [
        { id: 'ok', name: 'Found', status: 200, body: JSON.stringify({ id: 7, name: 'Grace' }) },
        { id: 'unauth', name: 'Unauthorized', status: 401, body: JSON.stringify({ error: 'unauthorized' }) },
        { id: 'invalid', name: 'Validation', status: 422, body: JSON.stringify({ error: 'bad_id' }) },
      ],
    });

    const mock = await startMockServer(tmpDir, { port: 0 });
    try {
      const res200 = await fetch(`${mock.url}/users/7`);
      expect(res200.status).toBe(200);
      expect(await res200.json()).toEqual({ id: 7, name: 'Grace' });

      const res401 = await fetch(`${mock.url}/users/7`, {
        headers: { 'x-mock-status': '401' },
      });
      expect(res401.status).toBe(401);

      const res422 = await fetch(`${mock.url}/users/7?_mockStatus=422`);
      expect(res422.status).toBe(422);
    } finally {
      await mock.stop();
    }
  });

  it('starts UI server and enforces remote share token, secret masking, and read-only guard', async () => {
    await initWorkspace(tmpDir, { name: 'ui-smoke' });
    await saveEnvironment(tmpDir, 'local', 'local', {
      API_TOKEN: 'super-secret-local-token',
    });

    const ui = await startUiServer(tmpDir, {
      port: 0,
      shareToken: 'tk_test_1234',
      shareMode: 'readonly',
    });

    try {
      // Local owner access succeeds without token and sees full secret
      const wsRes = await fetch(`${ui.localUrl}/api/workspace`);
      expect(wsRes.status).toBe(200);
      const wsJson = (await wsRes.json()) as {
        config: { name: string };
        environments: Array<{ name: string; local: Record<string, string> }>;
      };
      expect(wsJson.config.name).toBe('ui-smoke');
      expect(wsJson.environments.find((e) => e.name === 'local')?.local.API_TOKEN).toBe(
        'super-secret-local-token',
      );

      const pmRes = await fetch(`${ui.localUrl}/api/export/postman`);
      expect(pmRes.status).toBe(200);
      const pmJson = (await pmRes.json()) as { info: { schema: string } };
      expect(pmJson.info.schema).toContain('v2.1.0');

      // Remote tunneled visitor without token gets 401
      const unauthRemote = await fetch(`${ui.localUrl}/api/workspace`, {
        headers: { 'x-forwarded-for': '203.0.113.5' },
      });
      expect(unauthRemote.status).toBe(401);

      // Remote visitor with valid share token gets masked local secrets
      const authRemote = await fetch(`${ui.localUrl}/api/workspace`, {
        headers: {
          'x-forwarded-for': '203.0.113.5',
          'x-teskur-share': 'tk_test_1234',
        },
      });
      expect(authRemote.status).toBe(200);
      const remoteJson = (await authRemote.json()) as {
        environments: Array<{ name: string; local: Record<string, string> }>;
        serverInfo: { isRemoteViewer: boolean };
      };
      expect(remoteJson.serverInfo.isRemoteViewer).toBe(true);
      expect(remoteJson.environments.find((e) => e.name === 'local')?.local.API_TOKEN).not.toBe(
        'super-secret-local-token',
      );

      // Remote visitor in readonly mode cannot mutate requests
      const blockedMutation = await fetch(`${ui.localUrl}/api/collections`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '203.0.113.5',
          'x-teskur-share': 'tk_test_1234',
        },
        body: JSON.stringify({ id: 'hack', name: 'Hack' }),
      });
      expect(blockedMutation.status).toBe(403);
    } finally {
      await ui.stop();
    }
  });
});
