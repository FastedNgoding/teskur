import type { AssertionRule, Protocol } from './request.js';

export interface AssertionResult {
  rule: AssertionRule;
  passed: boolean;
  actual?: unknown;
  message: string;
}

export interface ExtractedVar {
  var: string;
  value: string;
  path: string;
  persisted: boolean;
}

export interface CookieItem {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: string;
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
    cookies: CookieItem[];
    body: string;
    bodySizeBytes: number;
    durationMs: number;
    isJson: boolean;
  };
  assertions: AssertionResult[];
  extracted: ExtractedVar[];
  refreshedAuth?: boolean;
  error?: string;
}

export interface DiffLine {
  type: 'equal' | 'added' | 'removed';
  text: string;
  leftLine?: number;
  rightLine?: number;
}

export interface JsonDiffEntry {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  left?: unknown;
  right?: unknown;
}

export interface ResponseDiffResult {
  leftId: string;
  rightId: string;
  statusChanged: boolean;
  leftStatus: number;
  rightStatus: number;
  durationDeltaMs: number;
  headerDiffs: Array<{ key: string; left?: string; right?: string }>;
  jsonDiffs: JsonDiffEntry[];
  lineDiff: DiffLine[];
}
