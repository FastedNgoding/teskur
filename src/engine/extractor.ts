import { JSONPath } from 'jsonpath-plus';
import type { ExtractedVar, ExtractRule } from '../types/index.js';

export function extractVariables(
  rules: ExtractRule[] | undefined,
  response: {
    status: number;
    headers: Record<string, string>;
    body: string;
  },
): ExtractedVar[] {
  if (!rules || rules.length === 0) return [];

  let parsedJson: unknown = undefined;
  let jsonAttempted = false;

  const getJson = (): unknown => {
    if (!jsonAttempted) {
      jsonAttempted = true;
      try {
        parsedJson = JSON.parse(response.body);
      } catch {
        parsedJson = undefined;
      }
    }
    return parsedJson;
  };

  const extracted: ExtractedVar[] = [];

  for (const rule of rules) {
    const source = rule.from ?? 'body';
    let value: unknown = undefined;

    if (source === 'status') {
      value = response.status;
    } else if (source === 'header') {
      const target = rule.path.toLowerCase();
      const matchedKey = Object.keys(response.headers).find((k) => k.toLowerCase() === target);
      value = matchedKey ? response.headers[matchedKey] : undefined;
    } else {
      const data = getJson();
      if (data !== undefined && data !== null && typeof data === 'object') {
        const pathExpr = rule.path.startsWith('$') ? rule.path : `$.${rule.path}`;
        const matches = JSONPath({ path: pathExpr, json: data as object, wrap: true }) as unknown[];
        if (matches.length > 0) {
          value = matches[0];
        }
      }
    }

    if (value !== undefined && value !== null) {
      const stringified = typeof value === 'string' ? value : JSON.stringify(value);
      extracted.push({
        var: rule.var,
        value: stringified,
        path: rule.path,
        persisted: Boolean(rule.persistToLocal),
      });
    }
  }

  return extracted;
}
