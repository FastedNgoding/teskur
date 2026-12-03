import { JSONPath } from 'jsonpath-plus';
import type { AssertionResult, AssertionRule } from '../types/index.js';

export interface AssertionContext {
  status: number;
  durationMs: number;
  headers: Record<string, string>;
  body: string;
  vars: Record<string, string>;
}

export function evaluateAssertions(
  rules: AssertionRule[] | undefined,
  ctx: AssertionContext,
): AssertionResult[] {
  if (!rules || rules.length === 0) return [];

  let parsedJson: unknown = undefined;
  let jsonParsed = false;
  let jsonValid = false;

  const ensureJson = (): { valid: boolean; data: unknown } => {
    if (!jsonParsed) {
      jsonParsed = true;
      try {
        parsedJson = JSON.parse(ctx.body);
        jsonValid = true;
      } catch {
        jsonValid = false;
      }
    }
    return { valid: jsonValid, data: parsedJson };
  };

  return rules.map((rule) => evaluateSingleAssertion(rule, ctx, ensureJson));
}

function evaluateSingleAssertion(
  rule: AssertionRule,
  ctx: AssertionContext,
  ensureJson: () => { valid: boolean; data: unknown },
): AssertionResult {
  switch (rule.type) {
    case 'status': {
      const actual = ctx.status;
      let passed = false;
      if (rule.op === 'eq') passed = actual === rule.expected;
      else if (rule.op === 'neq') passed = actual !== rule.expected;
      else if (rule.op === 'lt' && typeof rule.expected === 'number') passed = actual < rule.expected;
      else if (rule.op === 'lte' && typeof rule.expected === 'number') passed = actual <= rule.expected;
      else if (rule.op === 'gt' && typeof rule.expected === 'number') passed = actual > rule.expected;
      else if (rule.op === 'gte' && typeof rule.expected === 'number') passed = actual >= rule.expected;
      else if (rule.op === 'in' && Array.isArray(rule.expected)) passed = rule.expected.includes(actual);

      return {
        rule,
        passed,
        actual,
        message: passed
          ? `Status ${actual} ${rule.op} ${JSON.stringify(rule.expected)}`
          : `Expected status ${rule.op} ${JSON.stringify(rule.expected)}, got ${actual}`,
      };
    }

    case 'duration': {
      const actual = Math.round(ctx.durationMs);
      const passed = rule.op === 'lt' ? actual < rule.expectedMs : actual <= rule.expectedMs;
      return {
        rule,
        passed,
        actual,
        message: passed
          ? `Duration ${actual}ms ${rule.op} ${rule.expectedMs}ms`
          : `Expected duration ${rule.op} ${rule.expectedMs}ms, got ${actual}ms`,
      };
    }

    case 'header': {
      const target = rule.name.toLowerCase();
      const matchedKey = Object.keys(ctx.headers).find((k) => k.toLowerCase() === target);
      const actual = matchedKey ? ctx.headers[matchedKey] : undefined;

      let passed = false;
      if (rule.op === 'exists') passed = actual !== undefined;
      else if (rule.op === 'eq') passed = actual === rule.expected;
      else if (rule.op === 'contains') {
        passed = typeof actual === 'string' && typeof rule.expected === 'string' && actual.includes(rule.expected);
      }

      return {
        rule,
        passed,
        actual,
        message: passed
          ? `Header "${rule.name}" ${rule.op} check passed`
          : `Header "${rule.name}" ${rule.op} ${rule.expected ?? ''} failed (actual: ${actual ?? 'missing'})`,
      };
    }

    case 'body': {
      let passed = false;
      if (rule.op === 'contains') {
        passed = ctx.body.includes(rule.expected);
      } else if (rule.op === 'matches') {
        passed = new RegExp(rule.expected).test(ctx.body);
      }
      return {
        rule,
        passed,
        message: passed
          ? `Body ${rule.op} "${rule.expected}" passed`
          : `Expected body ${rule.op} "${rule.expected}"`,
      };
    }

    case 'var': {
      const actual = ctx.vars[rule.name];
      let passed = false;
      if (rule.op === 'exists') passed = actual !== undefined && actual !== '';
      else if (rule.op === 'eq') passed = actual === rule.expected;
      else if (rule.op === 'neq') passed = actual !== rule.expected;
      return {
        rule,
        passed,
        actual,
        message: passed
          ? `Variable "${rule.name}" ${rule.op} check passed`
          : `Variable "${rule.name}" ${rule.op} ${rule.expected ?? ''} failed (actual: ${actual ?? 'undefined'})`,
      };
    }

    case 'json': {
      const { valid, data } = ensureJson();
      if (!valid || data === null || typeof data !== 'object') {
        return {
          rule,
          passed: false,
          actual: undefined,
          message: `Response body is not valid JSON for path "${rule.path}"`,
        };
      }

      const pathExpr = rule.path.startsWith('$') ? rule.path : `$.${rule.path}`;
      const matches = JSONPath({ path: pathExpr, json: data as object, wrap: true }) as unknown[];
      const hasMatch = matches.length > 0;
      const actual = hasMatch ? matches[0] : undefined;

      let passed = false;
      if (rule.op === 'exists') {
        passed = hasMatch && actual !== undefined;
      } else if (rule.op === 'eq') {
        passed = hasMatch && JSON.stringify(actual) === JSON.stringify(rule.expected);
      } else if (rule.op === 'neq') {
        passed = !hasMatch || JSON.stringify(actual) !== JSON.stringify(rule.expected);
      } else if (rule.op === 'contains') {
        if (typeof actual === 'string') {
          passed = actual.includes(String(rule.expected ?? ''));
        } else if (Array.isArray(actual)) {
          passed = actual.some((item) => JSON.stringify(item) === JSON.stringify(rule.expected));
        }
      } else if (rule.op === 'type') {
        const actualType = Array.isArray(actual) ? 'array' : actual === null ? 'null' : typeof actual;
        passed = actualType === rule.expected;
      } else if (rule.op === 'length') {
        const len =
          typeof actual === 'string' || Array.isArray(actual)
            ? actual.length
            : actual && typeof actual === 'object'
              ? Object.keys(actual).length
              : -1;
        passed = len === rule.expected;
      }

      return {
        rule,
        passed,
        actual,
        message: passed
          ? `JSON ${rule.path} ${rule.op} ${rule.expected !== undefined ? JSON.stringify(rule.expected) : ''} passed`.trim()
          : `JSON ${rule.path} expected ${rule.op} ${rule.expected !== undefined ? JSON.stringify(rule.expected) : ''}, got ${JSON.stringify(actual)}`,
      };
    }
  }
}
