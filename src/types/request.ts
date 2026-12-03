import { z } from 'zod';

export const ProtocolSchema = z.enum(['http', 'graphql', 'websocket', 'sse']);
export type Protocol = z.infer<typeof ProtocolSchema>;

export const HttpMethodSchema = z.enum([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);
export type HttpMethod = z.infer<typeof HttpMethodSchema>;

export const EndpointStatusSchema = z.enum(['ready', 'wip', 'deprecated']);
export type EndpointStatus = z.infer<typeof EndpointStatusSchema>;

export const KeyValueItemSchema = z.object({
  key: z.string(),
  value: z.string().default(''),
  enabled: z.boolean().default(true),
  description: z.string().optional(),
  type: z.enum(['text', 'file']).optional(),
  filePath: z.string().optional(),
});
export type KeyValueItem = z.infer<typeof KeyValueItemSchema>;

export const AuthConfigSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('inherit') }),
  z.object({ type: z.literal('none') }),
  z.object({
    type: z.literal('bearer'),
    token: z.string(),
  }),
  z.object({
    type: z.literal('basic'),
    username: z.string(),
    password: z.string(),
  }),
  z.object({
    type: z.literal('apikey'),
    key: z.string(),
    value: z.string(),
    in: z.enum(['header', 'query']).default('header'),
  }),
  z.object({
    type: z.literal('oauth2'),
    grantType: z.enum(['client_credentials', 'password', 'refresh_token']).default('client_credentials'),
    tokenUrl: z.string(),
    clientId: z.string(),
    clientSecret: z.string().optional(),
    username: z.string().optional(),
    password: z.string().optional(),
    scope: z.string().optional(),
    refreshToken: z.string().optional(),
    accessTokenVar: z.string().default('ACCESS_TOKEN'),
  }),
]);
export type AuthConfig = z.infer<typeof AuthConfigSchema>;

export const BodyConfigSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({
    type: z.literal('json'),
    raw: z.string().default('{}'),
  }),
  z.object({
    type: z.literal('raw'),
    contentType: z.string().default('text/plain'),
    raw: z.string().default(''),
  }),
  z.object({
    type: z.literal('urlencoded'),
    items: z.array(KeyValueItemSchema).default([]),
  }),
  z.object({
    type: z.literal('formdata'),
    items: z.array(KeyValueItemSchema).default([]),
  }),
]);
export type BodyConfig = z.infer<typeof BodyConfigSchema>;

export const GraphQLConfigSchema = z.object({
  query: z.string().default(''),
  variables: z.string().optional(),
  operationName: z.string().optional(),
});
export type GraphQLConfig = z.infer<typeof GraphQLConfigSchema>;

export const WebSocketConfigSchema = z.object({
  protocols: z.array(z.string()).optional(),
  initialMessage: z.string().optional(),
  messages: z
    .array(
      z.object({
        name: z.string().optional(),
        payload: z.string(),
      }),
    )
    .optional(),
});
export type WebSocketConfig = z.infer<typeof WebSocketConfigSchema>;

export const ExtractRuleSchema = z.object({
  var: z.string().min(1),
  from: z.enum(['body', 'header', 'status']).default('body'),
  path: z.string().min(1),
  persistToLocal: z.boolean().optional(),
});
export type ExtractRule = z.infer<typeof ExtractRuleSchema>;

export const AssertionRuleSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('status'),
    op: z.enum(['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'in']).default('eq'),
    expected: z.union([z.number(), z.array(z.number())]),
  }),
  z.object({
    type: z.literal('duration'),
    op: z.enum(['lt', 'lte']).default('lt'),
    expectedMs: z.number().positive(),
  }),
  z.object({
    type: z.literal('json'),
    path: z.string(),
    op: z.enum(['eq', 'neq', 'exists', 'contains', 'type', 'length']).default('eq'),
    expected: z.unknown().optional(),
  }),
  z.object({
    type: z.literal('header'),
    name: z.string(),
    op: z.enum(['eq', 'contains', 'exists']).default('exists'),
    expected: z.string().optional(),
  }),
  z.object({
    type: z.literal('body'),
    op: z.enum(['contains', 'matches']).default('contains'),
    expected: z.string(),
  }),
  z.object({
    type: z.literal('var'),
    name: z.string(),
    op: z.enum(['exists', 'eq', 'neq']).default('exists'),
    expected: z.string().optional(),
  }),
]);
export type AssertionRule = z.infer<typeof AssertionRuleSchema>;

export const SavedExampleSchema = z.object({
  id: z.string(),
  name: z.string(),
  status: z.number().int().min(100).max(599),
  statusText: z.string().optional(),
  headers: z.record(z.string()).optional(),
  body: z.string().optional(),
  description: z.string().optional(),
});
export type SavedExample = z.infer<typeof SavedExampleSchema>;

export const RequestMetadataSchema = z.object({
  status: EndpointStatusSchema.default('ready'),
  owners: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  notes: z.string().optional(),
});
export type RequestMetadata = z.infer<typeof RequestMetadataSchema>;

export const RequestSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  collection: z.string().default('default'),
  protocol: ProtocolSchema.default('http'),
  method: HttpMethodSchema.default('GET'),
  url: z.string(),
  params: z.array(KeyValueItemSchema).optional(),
  headers: z.array(KeyValueItemSchema).optional(),
  auth: AuthConfigSchema.optional(),
  body: BodyConfigSchema.optional(),
  graphql: GraphQLConfigSchema.optional(),
  websocket: WebSocketConfigSchema.optional(),
  preRequest: z
    .object({
      setVars: z.record(z.string()).optional(),
      assertions: z.array(AssertionRuleSchema).optional(),
    })
    .optional(),
  extract: z.array(ExtractRuleSchema).optional(),
  assertions: z.array(AssertionRuleSchema).optional(),
  examples: z.array(SavedExampleSchema).optional(),
  meta: RequestMetadataSchema.optional(),
  order: z.number().optional(),
});
export type RequestSpec = z.infer<typeof RequestSpecSchema>;
