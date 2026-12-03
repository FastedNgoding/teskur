import { describe, expect, it } from 'vitest';
import {
  exportEnvironmentToPostman,
  exportToPostmanCollection,
  importFromOpenApi,
  importFromPostmanCollection,
  importFromPostmanEnvironment,
  parseCurl,
  toCurl,
} from '../src/interop/index.js';
import type { WorkspaceSnapshot } from '../src/types/index.js';

describe('Interop: Postman v2.1, OpenAPI 3.x, and cURL', () => {
  it('round-trips Workspace <-> Postman Collection v2.1 & Environment', () => {
    const ws: WorkspaceSnapshot = {
      rootDir: '/tmp/demo',
      config: { version: 1, name: 'Demo API', defaultEnvironment: 'local' },
      collections: [
        {
          id: 'users',
          name: 'Users',
          auth: { type: 'bearer', token: '{{API_TOKEN}}' },
        },
      ],
      requests: [
        {
          id: 'create-user',
          name: 'Create User',
          collection: 'users',
          protocol: 'http',
          method: 'POST',
          url: '{{BASE_URL}}/users',
          params: [{ key: 'notify', value: 'true', enabled: true }],
          headers: [{ key: 'X-Trace', value: '123', enabled: true }],
          auth: { type: 'inherit' },
          body: { type: 'json', raw: '{"email":"ada@example.com"}' },
          assertions: [{ type: 'status', op: 'eq', expected: 201 }],
          extract: [{ var: 'USER_ID', from: 'body', path: '$.id' }],
          examples: [
            {
              id: 'created-201',
              name: 'Created',
              status: 201,
              statusText: 'Created',
              body: '{"id":101}',
            },
          ],
          meta: { status: 'ready', owners: ['backend'], tags: ['users'], notes: 'Creates a user' },
        },
      ],
      environments: [
        {
          name: 'staging',
          shared: { BASE_URL: 'https://staging.example.com' },
          local: { API_TOKEN: 'super-secret-value' },
          merged: { BASE_URL: 'https://staging.example.com', API_TOKEN: 'super-secret-value' },
        },
      ],
    };

    const pmCol = exportToPostmanCollection(ws);
    expect(pmCol.info.schema).toContain('collection/v2.1.0');
    expect(pmCol.item).toHaveLength(1);
    expect(pmCol.item[0].item?.[0].event?.[0].script.exec.join('\n')).toContain('pm.environment.set');

    const imported = importFromPostmanCollection(pmCol);
    expect(imported.collections).toHaveLength(1);
    expect(imported.requests).toHaveLength(1);
    const req = imported.requests[0];
    expect(req.method).toBe('POST');
    expect(req.url).toBe('{{BASE_URL}}/users');
    expect(req.params?.[0].key).toBe('notify');
    expect(req.examples?.[0].status).toBe(201);

    // Environment export excludes local secrets by default
    const pmEnvSafe = exportEnvironmentToPostman(ws.environments[0]);
    expect(pmEnvSafe.values.some((v) => v.key === 'API_TOKEN')).toBe(false);

    const pmEnvFull = exportEnvironmentToPostman(ws.environments[0], { includeLocalSecrets: true });
    const importedEnv = importFromPostmanEnvironment(pmEnvFull);
    expect(importedEnv.shared.BASE_URL).toBe('https://staging.example.com');
    expect(importedEnv.local.API_TOKEN).toBe('super-secret-value');
  });

  it('imports OpenAPI 3.0 YAML into collections, requests, and mock examples', () => {
    const openapiYaml = `
openapi: 3.0.3
info:
  title: Orders Service
  version: 1.0.0
servers:
  - url: https://orders.example.com/v1
components:
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
  schemas:
    CreateOrder:
      type: object
      properties:
        sku:
          type: string
          example: "BOOK-42"
        qty:
          type: integer
          example: 2
paths:
  /orders:
    post:
      tags: [Orders]
      operationId: createOrder
      summary: Create order
      requestBody:
        content:
          application/json:
            schema:
              $ref: '#/components/schemas/CreateOrder'
      responses:
        '201':
          description: Order created
          content:
            application/json:
              example: { id: "ord_1", status: "pending" }
        '422':
          description: Validation error
`;
    const imported = importFromOpenApi(openapiYaml);
    expect(imported.baseUrl).toBe('https://orders.example.com/v1');
    expect(imported.collections[0].id).toBe('orders');
    expect(imported.requests).toHaveLength(1);
    const req = imported.requests[0];
    expect(req.url).toBe('{{BASE_URL}}/orders');
    expect(req.body?.type).toBe('json');
    if (req.body?.type === 'json') {
      expect(req.body.raw).toContain('BOOK-42');
    }
    expect(req.examples?.map((e) => e.status)).toEqual([201, 422]);
  });

  it('parses and generates cURL commands bidirectionally', () => {
    const cmd = `curl -X POST 'https://api.example.com/v1/tokens?scope=read' \\
      -H 'Authorization: Bearer tok_123' \\
      -H 'Content-Type: application/json' \\
      -d '{"grant":"refresh"}'`;

    const parsed = parseCurl(cmd, { collection: 'auth', name: 'Issue Token' });
    expect(parsed.method).toBe('POST');
    expect(parsed.url).toBe('https://api.example.com/v1/tokens');
    expect(parsed.params?.[0]).toMatchObject({ key: 'scope', value: 'read' });
    expect(parsed.auth).toEqual({ type: 'bearer', token: 'tok_123' });
    expect(parsed.body?.type).toBe('json');

    const regenerated = toCurl(parsed);
    expect(regenerated).toContain('curl -X POST');
    expect(regenerated).toContain('scope=read');
    expect(regenerated).toContain('Authorization: Bearer tok_123');
    expect(regenerated).toContain('"grant"');
  });
});
