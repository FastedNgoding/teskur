export type Protocol = 'http' | 'graphql' | 'websocket' | 'sse';
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS';
export type EndpointStatus = 'ready' | 'wip' | 'deprecated';

export interface KeyValueItem {
  key: string;
  value: string;
  enabled: boolean;
  description?: string;
  type?: 'text' | 'file';
  filePath?: string;
}

export type AuthConfig =
  | { type: 'inherit' }
  | { type: 'none' }
  | { type: 'bearer'; token: string }
  | { type: 'basic'; username: string; password: string }
  | { type: 'apikey'; key: string; value: string; in: 'header' | 'query' }
  | {
      type: 'oauth2';
      grantType: 'client_credentials' | 'password' | 'refresh_token';
      tokenUrl: string;
      clientId: string;
      clientSecret?: string;
      username?: string;
      password?: string;
      scope?: string;
      refreshToken?: string;
      accessTokenVar?: string;
    };

export type BodyConfig =
  | { type: 'none' }
  | { type: 'json'; raw: string }
  | { type: 'raw'; contentType?: string; raw: string }
  | { type: 'urlencoded'; items: KeyValueItem[] }
  | { type: 'formdata'; items: KeyValueItem[] };

export interface ExtractRule {
  var: string;
  from?: 'body' | 'header' | 'status';
  path: string;
  persistToLocal?: boolean;
}

export type AssertionRule =
  | { type: 'status'; op: 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'in'; expected: number | number[] }
  | { type: 'duration'; op: 'lt' | 'lte'; expectedMs: number }
  | { type: 'json'; path: string; op: 'eq' | 'neq' | 'exists' | 'contains' | 'type' | 'length'; expected?: unknown }
  | { type: 'header'; name: string; op: 'eq' | 'contains' | 'exists'; expected?: string }
  | { type: 'body'; op: 'contains' | 'matches'; expected: string }
  | { type: 'var'; name: string; op: 'exists' | 'eq' | 'neq'; expected?: string };

export interface SavedExample {
  id: string;
  name: string;
  status: number;
  statusText?: string;
  headers?: Record<string, string>;
  body?: string;
  description?: string;
}

export interface RequestMetadata {
  status: EndpointStatus;
  owners: string[];
  tags: string[];
  notes?: string;
}

export interface RequestSpec {
  id: string;
  name: string;
  collection: string;
  protocol: Protocol;
  method: HttpMethod;
  url: string;
  params?: KeyValueItem[];
  headers?: KeyValueItem[];
  auth?: AuthConfig;
  body?: BodyConfig;
  graphql?: { query: string; variables?: string; operationName?: string };
  websocket?: { protocols?: string[]; initialMessage?: string; messages?: Array<{ name?: string; payload: string }> };
  preRequest?: { setVars?: Record<string, string> };
  extract?: ExtractRule[];
  assertions?: AssertionRule[];
  examples?: SavedExample[];
  meta?: RequestMetadata;
  order?: number;
}

export interface RefreshHook {
  enabled: boolean;
  refreshRequestId?: string;
  oauth2?: AuthConfig;
  retryOn401: boolean;
}

export interface CollectionConfig {
  id: string;
  name: string;
  description?: string;
  auth?: AuthConfig;
  headers?: KeyValueItem[];
  variables?: Record<string, string>;
  on401?: RefreshHook;
}

export interface LoadedEnvironment {
  name: string;
  shared: Record<string, string>;
  local: Record<string, string>;
  merged: Record<string, string>;
}

export interface WorkspacePayload {
  rootDir: string;
  config: {
    version: 1;
    name: string;
    defaultEnvironment: string;
    auth?: AuthConfig;
    on401?: RefreshHook;
  };
  collections: CollectionConfig[];
  requests: RequestSpec[];
  environments: LoadedEnvironment[];
  serverInfo?: {
    port: number;
    shareMode: boolean;
    shareAccessMode?: 'readonly' | 'collaborative';
    isRemoteViewer?: boolean;
    publicUrl?: string | null;
    shareUrl?: string | null;
    tunnelProvider?: string | null;
    lanUrls: string[];
    runtimeVars: Record<string, Record<string, string>>;
  };
}

export type TunnelProvider = 'auto' | 'cloudflared' | 'localhost-run' | 'pinggy';

export interface ShareStatusPayload {
  active: boolean;
  provider: string | null;
  publicUrl: string | null;
  shareUrl?: string | null;
  token?: string;
  mode: 'readonly' | 'collaborative';
  lanUrls?: string[];
  error?: string | null;
  isRemoteViewer?: boolean;
}

export interface ExecutionResult {
  id: string;
  requestId: string;
  requestName: string;
  collection: string;
  environment: string;
  timestamp: string;
  protocol: Protocol;
  request: {
    method: string;
    url: string;
    headers: Record<string, string>;
    bodyPreview?: string;
  };
  response: {
    status: number;
    statusText: string;
    headers: Record<string, string>;
    cookies: Array<{ name: string; value: string; domain?: string; path?: string; httpOnly?: boolean; secure?: boolean }>;
    body: string;
    bodySizeBytes: number;
    durationMs: number;
    isJson: boolean;
  };
  assertions: Array<{ rule: AssertionRule; passed: boolean; actual?: unknown; message: string }>;
  extracted: Array<{ var: string; value: string; path: string; persisted: boolean }>;
  refreshedAuth?: boolean;
  error?: string;
}

export interface ResponseDiffResult {
  leftId: string;
  rightId: string;
  statusChanged: boolean;
  leftStatus: number;
  rightStatus: number;
  durationDeltaMs: number;
  headerDiffs: Array<{ key: string; left?: string; right?: string }>;
  jsonDiffs: Array<{ path: string; kind: 'added' | 'removed' | 'changed'; left?: unknown; right?: unknown }>;
  lineDiff: Array<{ type: 'equal' | 'added' | 'removed'; text: string; leftLine?: number; rightLine?: number }>;
}
