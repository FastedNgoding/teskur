import type { HttpMethod, KeyValueItem, RequestSpec } from '../types/index.js';
import { sanitizeSegment } from '../storage/paths.js';
import { interpolateString } from '../engine/variables.js';

function tokenizeShellArgs(command: string): string[] {
  const normalized = command.replace(/\\\r?\n/g, ' ').trim();
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < normalized.length) {
        current += normalized[i + 1];
        i++;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else if (ch === '\\' && i + 1 < normalized.length) {
      current += normalized[i + 1];
      i++;
    } else {
      current += ch;
    }
  }

  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

const VALID_METHODS = new Set<HttpMethod>([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'HEAD',
  'OPTIONS',
]);

export function parseCurl(curlCommand: string, options?: { collection?: string; name?: string }): RequestSpec {
  const tokens = tokenizeShellArgs(curlCommand);
  if (tokens.length === 0) {
    throw new Error('Empty cURL command');
  }

  let idx = 0;
  if (tokens[0].toLowerCase() === 'curl') {
    idx = 1;
  }

  let method: HttpMethod | null = null;
  let forceGet = false;
  let rawUrl = '';
  const headers: KeyValueItem[] = [];
  const dataParts: string[] = [];
  const urlencodedParts: string[] = [];
  const formItems: KeyValueItem[] = [];
  let basicUserPass: string | null = null;

  while (idx < tokens.length) {
    const tok = tokens[idx];

    if (tok === '-X' || tok === '--request') {
      const m = (tokens[++idx] ?? 'GET').toUpperCase() as HttpMethod;
      if (VALID_METHODS.has(m)) method = m;
    } else if (tok === '-H' || tok === '--header') {
      const headerLine = tokens[++idx] ?? '';
      const colonIdx = headerLine.indexOf(':');
      if (colonIdx !== -1) {
        headers.push({
          key: headerLine.slice(0, colonIdx).trim(),
          value: headerLine.slice(colonIdx + 1).trim(),
          enabled: true,
        });
      }
    } else if (
      tok === '-d' ||
      tok === '--data' ||
      tok === '--data-raw' ||
      tok === '--data-binary' ||
      tok === '--data-ascii'
    ) {
      dataParts.push(tokens[++idx] ?? '');
    } else if (tok === '--data-urlencode') {
      urlencodedParts.push(tokens[++idx] ?? '');
    } else if (tok === '-F' || tok === '--form') {
      const formSpec = tokens[++idx] ?? '';
      const eqIdx = formSpec.indexOf('=');
      if (eqIdx !== -1) {
        const key = formSpec.slice(0, eqIdx);
        const val = formSpec.slice(eqIdx + 1);
        if (val.startsWith('@')) {
          formItems.push({
            key,
            value: '',
            enabled: true,
            type: 'file',
            filePath: val.slice(1),
          });
        } else {
          formItems.push({ key, value: val, enabled: true, type: 'text' });
        }
      }
    } else if (tok === '-u' || tok === '--user') {
      basicUserPass = tokens[++idx] ?? '';
    } else if (tok === '-A' || tok === '--user-agent') {
      headers.push({ key: 'User-Agent', value: tokens[++idx] ?? '', enabled: true });
    } else if (tok === '-b' || tok === '--cookie') {
      headers.push({ key: 'Cookie', value: tokens[++idx] ?? '', enabled: true });
    } else if (tok === '--url') {
      rawUrl = tokens[++idx] ?? '';
    } else if (tok === '-G' || tok === '--get') {
      forceGet = true;
    } else if (tok === '-k' || tok === '--insecure' || tok === '-L' || tok === '--location' || tok === '-s' || tok === '--silent' || tok === '-i' || tok === '--include' || tok === '-v' || tok === '--verbose') {
      // known unary flags
    } else if (!tok.startsWith('-') && !rawUrl) {
      rawUrl = tok;
    }

    idx++;
  }

  if (!rawUrl) {
    throw new Error('Could not find target URL in cURL command');
  }

  // Extract query parameters cleanly if URL parses
  let cleanUrl = rawUrl;
  const params: KeyValueItem[] = [];
  try {
    const parsed = new URL(rawUrl);
    if (Array.from(parsed.searchParams.keys()).length > 0) {
      parsed.searchParams.forEach((value, key) => {
        params.push({ key, value, enabled: true });
      });
      cleanUrl = `${parsed.origin}${parsed.pathname}`;
    }
  } catch {
    // Keep URL as-is (may contain {{VARIABLE}})
  }

  let auth: RequestSpec['auth'] = undefined;
  const authHeaderIdx = headers.findIndex((h) => h.key.toLowerCase() === 'authorization');
  if (authHeaderIdx !== -1) {
    const val = headers[authHeaderIdx].value;
    if (/^Bearer\s+/i.test(val)) {
      auth = { type: 'bearer', token: val.replace(/^Bearer\s+/i, '').trim() };
      headers.splice(authHeaderIdx, 1);
    }
  } else if (basicUserPass) {
    const [username, ...rest] = basicUserPass.split(':');
    auth = { type: 'basic', username, password: rest.join(':') };
  }

  let body: RequestSpec['body'] = { type: 'none' };
  let protocol: RequestSpec['protocol'] = 'http';
  let graphql: RequestSpec['graphql'] = undefined;

  if (formItems.length > 0) {
    body = { type: 'formdata', items: formItems };
  } else if (urlencodedParts.length > 0) {
    body = {
      type: 'urlencoded',
      items: urlencodedParts.map((part) => {
        const [k, ...v] = part.split('=');
        return { key: k, value: v.join('='), enabled: true };
      }),
    };
  } else if (dataParts.length > 0) {
    const joined = dataParts.join('&');
    const contentType = headers.find((h) => h.key.toLowerCase() === 'content-type')?.value ?? '';
    if (contentType.includes('application/x-www-form-urlencoded')) {
      const sp = new URLSearchParams(joined);
      const items: KeyValueItem[] = [];
      sp.forEach((value, key) => items.push({ key, value, enabled: true }));
      body = { type: 'urlencoded', items };
    } else {
      try {
        const parsedJson = JSON.parse(joined) as Record<string, unknown>;
        if (parsedJson && typeof parsedJson.query === 'string' && cleanUrl.toLowerCase().includes('graphql')) {
          protocol = 'graphql';
          graphql = {
            query: parsedJson.query,
            variables: parsedJson.variables ? JSON.stringify(parsedJson.variables, null, 2) : undefined,
          };
        } else {
          body = { type: 'json', raw: JSON.stringify(parsedJson, null, 2) };
        }
      } catch {
        body = {
          type: 'raw',
          contentType: contentType || 'text/plain',
          raw: joined,
        };
      }
    }
  }

  const finalMethod: HttpMethod = forceGet
    ? 'GET'
    : method ?? (dataParts.length > 0 || formItems.length > 0 || urlencodedParts.length > 0 ? 'POST' : 'GET');

  const reqName = options?.name || `${finalMethod} ${cleanUrl}`;
  const reqId = sanitizeSegment(reqName);

  return {
    id: reqId,
    name: reqName,
    collection: options?.collection ?? 'default',
    protocol,
    method: finalMethod,
    url: cleanUrl,
    params: params.length > 0 ? params : undefined,
    headers: headers.length > 0 ? headers : undefined,
    auth,
    body,
    graphql,
    meta: { status: 'ready', owners: [], tags: ['curl-import'] },
  };
}

function shellEscapeSingle(val: string): string {
  return `'${val.replace(/'/g, `'\\''`)}'`;
}

export function toCurl(request: RequestSpec, vars: Record<string, string> = {}): string {
  const resolve = (v: string) => (Object.keys(vars).length > 0 ? interpolateString(v, vars) : v);

  let url = resolve(request.url);
  const enabledParams = (request.params ?? []).filter((p) => p.enabled && p.key);
  if (enabledParams.length > 0) {
    const qs = enabledParams
      .map((p) => `${encodeURIComponent(resolve(p.key))}=${encodeURIComponent(resolve(p.value))}`)
      .join('&');
    url += (url.includes('?') ? '&' : '?') + qs;
  }

  const method = request.protocol === 'graphql' ? 'POST' : request.method;
  const parts: string[] = [`curl -X ${method} ${shellEscapeSingle(url)}`];

  for (const h of request.headers ?? []) {
    if (!h.enabled || !h.key) continue;
    parts.push(`-H ${shellEscapeSingle(`${resolve(h.key)}: ${resolve(h.value)}`)}`);
  }

  if (request.auth?.type === 'bearer') {
    parts.push(`-H ${shellEscapeSingle(`Authorization: Bearer ${resolve(request.auth.token)}`)}`);
  } else if (request.auth?.type === 'basic') {
    parts.push(`-u ${shellEscapeSingle(`${resolve(request.auth.username)}:${resolve(request.auth.password)}`)}`);
  } else if (request.auth?.type === 'apikey' && request.auth.in === 'header') {
    parts.push(`-H ${shellEscapeSingle(`${resolve(request.auth.key)}: ${resolve(request.auth.value)}`)}`);
  }

  if (request.protocol === 'graphql') {
    parts.push(`-H 'Content-Type: application/json'`);
    const payload: Record<string, unknown> = { query: resolve(request.graphql?.query ?? '') };
    if (request.graphql?.variables?.trim()) {
      try {
        payload.variables = JSON.parse(resolve(request.graphql.variables));
      } catch {
        payload.variables = resolve(request.graphql.variables);
      }
    }
    parts.push(`-d ${shellEscapeSingle(JSON.stringify(payload))}`);
  } else if (request.body && request.body.type !== 'none') {
    if (request.body.type === 'json') {
      parts.push(`-H 'Content-Type: application/json'`);
      parts.push(`-d ${shellEscapeSingle(resolve(request.body.raw))}`);
    } else if (request.body.type === 'raw') {
      if (request.body.contentType) {
        parts.push(`-H ${shellEscapeSingle(`Content-Type: ${request.body.contentType}`)}`);
      }
      parts.push(`-d ${shellEscapeSingle(resolve(request.body.raw))}`);
    } else if (request.body.type === 'urlencoded') {
      for (const item of request.body.items) {
        if (!item.enabled || !item.key) continue;
        parts.push(`--data-urlencode ${shellEscapeSingle(`${resolve(item.key)}=${resolve(item.value)}`)}`);
      }
    } else if (request.body.type === 'formdata') {
      for (const item of request.body.items) {
        if (!item.enabled || !item.key) continue;
        if (item.type === 'file' && item.filePath) {
          parts.push(`-F ${shellEscapeSingle(`${resolve(item.key)}=@${resolve(item.filePath)}`)}`);
        } else {
          parts.push(`-F ${shellEscapeSingle(`${resolve(item.key)}=${resolve(item.value)}`)}`);
        }
      }
    }
  }

  return parts.join(' \\\n  ');
}
