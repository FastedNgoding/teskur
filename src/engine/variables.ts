import crypto from 'node:crypto';

function resolveBuiltinVariable(name: string): string | undefined {
  switch (name) {
    case '$timestamp':
      return String(Math.floor(Date.now() / 1000));
    case '$isoTimestamp':
      return new Date().toISOString();
    case '$uuid':
    case '$guid':
      return crypto.randomUUID();
    case '$randomInt':
      return String(Math.floor(Math.random() * 10000));
    default:
      return undefined;
  }
}

export function interpolateString(input: string, vars: Record<string, string>): string {
  if (!input || !input.includes('{{')) return input;

  return input.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (match, rawName: string) => {
    const name = rawName.trim();
    if (Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined) {
      return String(vars[name]);
    }
    const builtin = resolveBuiltinVariable(name);
    if (builtin !== undefined) {
      return builtin;
    }
    return match;
  });
}

export function interpolateObject<T>(value: T, vars: Record<string, string>): T {
  if (typeof value === 'string') {
    return interpolateString(value, vars) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => interpolateObject(item, vars)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = interpolateObject(v, vars);
    }
    return out as T;
  }
  return value;
}

export function mergeVariableScopes(
  ...scopes: Array<Record<string, string> | undefined>
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const scope of scopes) {
    if (!scope) continue;
    for (const [k, v] of Object.entries(scope)) {
      if (v !== undefined) {
        merged[k] = String(v);
      }
    }
  }
  return merged;
}
