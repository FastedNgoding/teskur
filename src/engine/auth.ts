import type { AuthConfig, CollectionConfig, RequestSpec, WorkspaceConfig } from '../types/index.js';
import { interpolateString } from './variables.js';

export function resolveEffectiveAuth(
  request: RequestSpec,
  collection?: CollectionConfig,
  workspace?: WorkspaceConfig,
): AuthConfig {
  if (request.auth && request.auth.type !== 'inherit') {
    return request.auth;
  }
  if (collection?.auth && collection.auth.type !== 'inherit') {
    return collection.auth;
  }
  if (workspace?.auth && workspace.auth.type !== 'inherit') {
    return workspace.auth;
  }
  return { type: 'none' };
}

export async function fetchOAuth2Token(
  auth: Extract<AuthConfig, { type: 'oauth2' }>,
  vars: Record<string, string>,
  fetchImpl: typeof fetch = fetch,
): Promise<{ accessToken: string; refreshToken?: string }> {
  const tokenUrl = interpolateString(auth.tokenUrl, vars);
  const params = new URLSearchParams();
  params.set('grant_type', auth.grantType);
  params.set('client_id', interpolateString(auth.clientId, vars));
  if (auth.clientSecret) {
    params.set('client_secret', interpolateString(auth.clientSecret, vars));
  }
  if (auth.scope) {
    params.set('scope', interpolateString(auth.scope, vars));
  }
  if (auth.grantType === 'password') {
    if (auth.username) params.set('username', interpolateString(auth.username, vars));
    if (auth.password) params.set('password', interpolateString(auth.password, vars));
  }
  if (auth.grantType === 'refresh_token' && auth.refreshToken) {
    params.set('refresh_token', interpolateString(auth.refreshToken, vars));
  }

  const res = await fetchImpl(tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: params.toString(),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`OAuth2 token request failed (${res.status}): ${errBody}`);
  }

  const data = (await res.json()) as { access_token?: string; refresh_token?: string };
  if (!data.access_token) {
    throw new Error('OAuth2 token response did not contain access_token');
  }

  const targetVar = auth.accessTokenVar || 'ACCESS_TOKEN';
  vars[targetVar] = data.access_token;
  if (data.refresh_token) {
    vars[`${targetVar}_REFRESH`] = data.refresh_token;
  }

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
  };
}

export async function applyAuth(
  auth: AuthConfig,
  vars: Record<string, string>,
  headers: Record<string, string>,
  queryParams: URLSearchParams,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  switch (auth.type) {
    case 'none':
    case 'inherit':
      return;

    case 'bearer': {
      const token = interpolateString(auth.token, vars);
      if (token && !hasHeader(headers, 'authorization')) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      return;
    }

    case 'basic': {
      const user = interpolateString(auth.username, vars);
      const pass = interpolateString(auth.password, vars);
      if (!hasHeader(headers, 'authorization')) {
        const encoded = Buffer.from(`${user}:${pass}`, 'utf8').toString('base64');
        headers['Authorization'] = `Basic ${encoded}`;
      }
      return;
    }

    case 'apikey': {
      const key = interpolateString(auth.key, vars);
      const value = interpolateString(auth.value, vars);
      if (!key) return;
      if (auth.in === 'query') {
        if (!queryParams.has(key)) {
          queryParams.set(key, value);
        }
      } else if (!hasHeader(headers, key)) {
        headers[key] = value;
      }
      return;
    }

    case 'oauth2': {
      const varName = auth.accessTokenVar || 'ACCESS_TOKEN';
      let token = vars[varName];
      if (!token) {
        const fetched = await fetchOAuth2Token(auth, vars, fetchImpl);
        token = fetched.accessToken;
      }
      if (token && !hasHeader(headers, 'authorization')) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      return;
    }
  }
}

function hasHeader(headers: Record<string, string>, target: string): boolean {
  const lower = target.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === lower);
}
