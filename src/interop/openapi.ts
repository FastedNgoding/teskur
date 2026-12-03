import YAML from 'yaml';
import type {
  AuthConfig,
  CollectionConfig,
  HttpMethod,
  KeyValueItem,
  RequestSpec,
  SavedExample,
} from '../types/index.js';
import { sanitizeSegment } from '../storage/paths.js';

interface OpenApiDocument {
  openapi?: string;
  swagger?: string;
  info?: { title?: string; version?: string; description?: string };
  servers?: Array<{ url: string; description?: string }>;
  host?: string;
  basePath?: string;
  schemes?: string[];
  paths?: Record<string, Record<string, OpenApiOperation>>;
  components?: {
    schemas?: Record<string, unknown>;
    securitySchemes?: Record<string, OpenApiSecurityScheme>;
  };
  securityDefinitions?: Record<string, OpenApiSecurityScheme>;
}

interface OpenApiSecurityScheme {
  type?: string;
  scheme?: string;
  in?: string;
  name?: string;
}

interface OpenApiParameter {
  name: string;
  in: 'query' | 'header' | 'path' | 'cookie';
  required?: boolean;
  description?: string;
  schema?: Record<string, unknown>;
  example?: unknown;
}

interface OpenApiOperation {
  summary?: string;
  description?: string;
  operationId?: string;
  tags?: string[];
  parameters?: OpenApiParameter[];
  requestBody?: {
    content?: Record<
      string,
      {
        schema?: Record<string, unknown>;
        example?: unknown;
        examples?: Record<string, { value?: unknown }>;
      }
    >;
  };
  responses?: Record<
    string,
    {
      description?: string;
      content?: Record<
        string,
        {
          schema?: Record<string, unknown>;
          example?: unknown;
          examples?: Record<string, { value?: unknown }>;
        }
      >;
      examples?: Record<string, unknown>;
    }
  >;
}

const HTTP_METHODS = new Set<string>(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);

function resolveSchemaRef(doc: OpenApiDocument, ref: string): Record<string, unknown> | undefined {
  if (!ref.startsWith('#/')) return undefined;
  const parts = ref.slice(2).split('/');
  let cur: unknown = doc;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur && typeof cur === 'object' ? (cur as Record<string, unknown>) : undefined;
}

function sampleFromSchema(
  doc: OpenApiDocument,
  schema: Record<string, unknown> | undefined,
  depth = 0,
): unknown {
  if (!schema || depth > 4) return {};
  if (typeof schema.$ref === 'string') {
    const resolved = resolveSchemaRef(doc, schema.$ref);
    return sampleFromSchema(doc, resolved, depth + 1);
  }
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;

  const type = schema.type;
  if (type === 'object' || schema.properties) {
    const out: Record<string, unknown> = {};
    const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>;
    for (const [key, propSchema] of Object.entries(props)) {
      out[key] = sampleFromSchema(doc, propSchema, depth + 1);
    }
    return out;
  }
  if (type === 'array') {
    const items = schema.items as Record<string, unknown> | undefined;
    return [sampleFromSchema(doc, items, depth + 1)];
  }
  if (type === 'integer' || type === 'number') return 0;
  if (type === 'boolean') return true;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if (schema.format === 'email') return 'user@example.com';
  if (schema.format === 'uuid') return '{{$uuid}}';
  if (schema.format === 'date-time') return '{{$isoTimestamp}}';
  return 'string';
}

function mapSecurityScheme(doc: OpenApiDocument): AuthConfig | undefined {
  const schemes = doc.components?.securitySchemes ?? doc.securityDefinitions;
  if (!schemes) return undefined;
  const first = Object.values(schemes)[0];
  if (!first) return undefined;
  if (first.type === 'http' && first.scheme === 'bearer') {
    return { type: 'bearer', token: '{{API_TOKEN}}' };
  }
  if (first.type === 'http' && first.scheme === 'basic') {
    return { type: 'basic', username: '{{USERNAME}}', password: '{{PASSWORD}}' };
  }
  if (first.type === 'apiKey' && first.name) {
    return {
      type: 'apikey',
      key: first.name,
      value: '{{API_KEY}}',
      in: first.in === 'query' ? 'query' : 'header',
    };
  }
  return undefined;
}

export function importFromOpenApi(rawText: string): {
  baseUrl: string;
  collections: CollectionConfig[];
  requests: RequestSpec[];
} {
  let doc: OpenApiDocument;
  try {
    doc = JSON.parse(rawText) as OpenApiDocument;
  } catch {
    doc = YAML.parse(rawText) as OpenApiDocument;
  }

  if (!doc || (!doc.openapi && !doc.swagger) || !doc.paths) {
    throw new Error('Invalid OpenAPI / Swagger specification: missing openapi/swagger version or paths');
  }

  let baseUrl = 'http://localhost:3000';
  if (doc.servers && doc.servers[0]?.url) {
    baseUrl = doc.servers[0].url;
  } else if (doc.host) {
    const scheme = doc.schemes?.[0] ?? 'https';
    baseUrl = `${scheme}://${doc.host}${doc.basePath ?? ''}`;
  }

  const defaultAuth = mapSecurityScheme(doc);
  const collectionMap = new Map<string, CollectionConfig>();
  const requests: RequestSpec[] = [];
  let order = 1;

  for (const [rawPath, pathItem] of Object.entries(doc.paths)) {
    for (const [methodKey, op] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.has(methodKey.toLowerCase()) || !op) continue;
      const method = methodKey.toUpperCase() as HttpMethod;
      const tag = op.tags?.[0] || doc.info?.title || 'api';
      const colId = sanitizeSegment(tag);

      if (!collectionMap.has(colId)) {
        collectionMap.set(colId, {
          id: colId,
          name: tag,
          description: doc.info?.description,
          auth: defaultAuth,
        });
      }

      const params: KeyValueItem[] = [];
      const headers: KeyValueItem[] = [];
      for (const p of op.parameters ?? []) {
        const sampleVal =
          p.example !== undefined
            ? String(p.example)
            : p.schema?.default !== undefined
              ? String(p.schema.default)
              : '';
        if (p.in === 'query') {
          params.push({
            key: p.name,
            value: sampleVal,
            enabled: Boolean(p.required),
            description: p.description,
          });
        } else if (p.in === 'header') {
          headers.push({
            key: p.name,
            value: sampleVal,
            enabled: Boolean(p.required),
            description: p.description,
          });
        }
      }

      let body: RequestSpec['body'] = { type: 'none' };
      const jsonContent = op.requestBody?.content?.['application/json'];
      if (jsonContent) {
        const firstNamedEx = jsonContent.examples
          ? Object.values(jsonContent.examples)[0]?.value
          : undefined;
        const sample =
          jsonContent.example ??
          firstNamedEx ??
          sampleFromSchema(doc, jsonContent.schema);
        body = {
          type: 'json',
          raw: JSON.stringify(sample, null, 2),
        };
      } else if (op.requestBody?.content?.['application/x-www-form-urlencoded']) {
        body = { type: 'urlencoded', items: [] };
      } else if (op.requestBody?.content?.['multipart/form-data']) {
        body = { type: 'formdata', items: [] };
      }

      const examples: SavedExample[] = [];
      for (const [statusKey, resSpec] of Object.entries(op.responses ?? {})) {
        const code = Number.parseInt(statusKey, 10);
        if (Number.isNaN(code) || code < 100 || code > 599) continue;

        const resJson = resSpec.content?.['application/json'];
        const firstNamed = resJson?.examples ? Object.values(resJson.examples)[0]?.value : undefined;
        const samplePayload =
          resJson?.example ??
          firstNamed ??
          (resJson?.schema ? sampleFromSchema(doc, resJson.schema) : undefined);

        examples.push({
          id: `status-${code}`,
          name: resSpec.description || `HTTP ${code}`,
          status: code,
          headers: resJson ? { 'content-type': 'application/json' } : undefined,
          body:
            samplePayload !== undefined
              ? JSON.stringify(samplePayload, null, 2)
              : JSON.stringify({ message: resSpec.description ?? `Response ${code}` }, null, 2),
          description: resSpec.description,
        });
      }

      const normalizedPath = rawPath.replace(/\{([^}]+)\}/g, '{{$1}}');
      const reqId = sanitizeSegment(
        op.operationId || `${method.toLowerCase()}-${rawPath.replace(/[{}]/g, '')}`,
      );
      const uniqueId = requests.some((r) => r.collection === colId && r.id === reqId)
        ? `${reqId}-${order}`
        : reqId;

      requests.push({
        id: uniqueId,
        name: op.summary || op.operationId || `${method} ${rawPath}`,
        collection: colId,
        protocol: 'http',
        method,
        url: `{{BASE_URL}}${normalizedPath}`,
        params: params.length > 0 ? params : undefined,
        headers: headers.length > 0 ? headers : undefined,
        auth: defaultAuth ? { type: 'inherit' } : undefined,
        body,
        assertions: [{ type: 'status', op: 'lt', expected: 500 }],
        examples: examples.length > 0 ? examples : undefined,
        meta: {
          status: 'ready',
          owners: [],
          tags: op.tags ?? [],
          notes: op.description,
        },
        order: order++,
      });
    }
  }

  return {
    baseUrl,
    collections: Array.from(collectionMap.values()),
    requests,
  };
}
