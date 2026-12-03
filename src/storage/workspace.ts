import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import {
  CollectionConfig,
  CollectionConfigSchema,
  EnvironmentDataSchema,
  LoadedEnvironment,
  RequestSpec,
  RequestSpecSchema,
  WorkspaceConfig,
  WorkspaceConfigSchema,
  WorkspaceSnapshot,
} from '../types/index.js';
import {
  COLLECTION_FILE,
  getCollectionDir,
  getCollectionFilePath,
  getCollectionsDir,
  getEnvFilePath,
  getEnvironmentsDir,
  getHistoryDir,
  getRequestFilePath,
  getTeskurDir,
  getWorkspaceFilePath,
  sanitizeSegment,
} from './paths.js';
import { checkSharedEnvironmentSecrets } from './secret-guard.js';

const TESKUR_GITIGNORE = `# Ignore local secret overrides and local run history
*.local.*
environments/*.local.yaml
environments/*.local.yml
history/
`;

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readYamlFile<T>(filePath: string): Promise<T | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    // Strip null bytes in case a previous write was interrupted
    const cleaned = raw.replace(/\0/g, '').trim();
    if (!cleaned) return null;
    const parsed = YAML.parse(cleaned);
    if (!isPlainObject(parsed)) {
      return null;
    }
    return parsed as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    return null;
  }
}

async function writeYamlFile(filePath: string, data: unknown): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const content = YAML.stringify(data, {
    indent: 2,
    lineWidth: 120,
  });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp-${process.pid}-${Date.now()}`);
  try {
    await fs.writeFile(tmpPath, content, 'utf8');
    await fs.rename(tmpPath, filePath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export async function workspaceExists(rootDir: string): Promise<boolean> {
  return fileExists(getWorkspaceFilePath(rootDir));
}

export async function findWorkspaceRoot(startDir: string = process.cwd()): Promise<string> {
  let current = path.resolve(startDir);
  while (true) {
    if (await workspaceExists(current)) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(startDir);
    }
    current = parent;
  }
}

export async function initWorkspace(
  rootDir: string,
  options?: { name?: string; force?: boolean },
): Promise<WorkspaceSnapshot> {
  const teskurDir = getTeskurDir(rootDir);
  const wsPath = getWorkspaceFilePath(rootDir);

  if ((await fileExists(wsPath)) && !options?.force) {
    return loadWorkspace(rootDir);
  }

  await fs.mkdir(getCollectionsDir(rootDir), { recursive: true });
  await fs.mkdir(getEnvironmentsDir(rootDir), { recursive: true });
  await fs.mkdir(getHistoryDir(rootDir), { recursive: true });

  await fs.writeFile(path.join(teskurDir, '.gitignore'), TESKUR_GITIGNORE, 'utf8');

  const workspaceConfig: WorkspaceConfig = WorkspaceConfigSchema.parse({
    version: 1,
    name: options?.name ?? path.basename(path.resolve(rootDir)),
    defaultEnvironment: 'local',
  });
  await writeYamlFile(wsPath, workspaceConfig);

  // Default environments
  await saveEnvironment(rootDir, 'local', 'shared', {
    BASE_URL: 'http://localhost:3000',
    API_PREFIX: '/api/v1',
  });
  await saveEnvironment(rootDir, 'local', 'local', {
    API_TOKEN: '',
  });
  await saveEnvironment(rootDir, 'staging', 'shared', {
    BASE_URL: 'https://staging-api.example.com',
    API_PREFIX: '/api/v1',
  });
  await saveEnvironment(rootDir, 'production', 'shared', {
    BASE_URL: 'https://api.example.com',
    API_PREFIX: '/api/v1',
  });

  // Starter collection & healthcheck request
  const starterCollection: CollectionConfig = {
    id: 'core',
    name: 'Core API',
    description: 'Starter API collection',
    auth: { type: 'none' },
  };
  await saveCollection(rootDir, starterCollection);

  const starterRequest: RequestSpec = RequestSpecSchema.parse({
    id: 'health-check',
    name: 'Health Check',
    collection: 'core',
    protocol: 'http',
    method: 'GET',
    url: '{{BASE_URL}}/health',
    headers: [{ key: 'Accept', value: 'application/json', enabled: true }],
    assertions: [
      { type: 'status', op: 'eq', expected: 200 },
      { type: 'duration', op: 'lt', expectedMs: 2000 },
    ],
    examples: [
      {
        id: 'ok-200',
        name: 'Healthy response',
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'ok', service: 'teskur-demo' }, null, 2),
      },
    ],
    meta: {
      status: 'ready',
      owners: ['platform'],
      tags: ['health'],
      notes: 'Verifies service liveness and response latency.',
    },
    order: 1,
  });
  await saveRequest(rootDir, starterRequest);

  return loadWorkspace(rootDir);
}

export async function loadWorkspace(rootDir: string): Promise<WorkspaceSnapshot> {
  const wsPath = getWorkspaceFilePath(rootDir);
  const rawConfig = await readYamlFile<unknown>(wsPath);
  const configResult = WorkspaceConfigSchema.safeParse(rawConfig ?? {});
  const config = configResult.success ? configResult.data : WorkspaceConfigSchema.parse({});

  const collections: CollectionConfig[] = [];
  const requests: RequestSpec[] = [];

  const collectionsDir = getCollectionsDir(rootDir);
  if (await fileExists(collectionsDir)) {
    const entries = await fs.readdir(collectionsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const colId = entry.name;
      const colDir = path.join(collectionsDir, colId);
      const colFile = path.join(colDir, COLLECTION_FILE);
      const rawCol = await readYamlFile<unknown>(colFile);
      const parsedCol = rawCol ? CollectionConfigSchema.safeParse(rawCol) : null;
      if (parsedCol?.success) {
        collections.push(parsedCol.data);
      } else {
        collections.push({ id: colId, name: colId });
      }

      const files = await fs.readdir(colDir, { withFileTypes: true });
      for (const file of files) {
        if (!file.isFile()) continue;
        if (file.name === COLLECTION_FILE) continue;
        if (!file.name.endsWith('.yaml') && !file.name.endsWith('.yml')) continue;

        const reqPath = path.join(colDir, file.name);
        const rawReq = await readYamlFile<Record<string, unknown>>(reqPath);
        if (!rawReq) continue;
        const parsedReq = RequestSpecSchema.safeParse({
          ...rawReq,
          collection: rawReq.collection ?? colId,
        });
        if (parsedReq.success) {
          requests.push(parsedReq.data);
        }
      }
    }
  }

  requests.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name));
  collections.sort((a, b) => a.name.localeCompare(b.name));

  const environments = await loadAllEnvironments(rootDir);

  return {
    rootDir,
    config,
    collections,
    requests,
    environments,
  };
}

export async function loadAllEnvironments(rootDir: string): Promise<LoadedEnvironment[]> {
  const envDir = getEnvironmentsDir(rootDir);
  if (!(await fileExists(envDir))) return [];

  const files = await fs.readdir(envDir, { withFileTypes: true });
  const envMap = new Map<string, { shared: Record<string, string>; local: Record<string, string> }>();

  for (const file of files) {
    if (!file.isFile()) continue;
    const match = file.name.match(/^(.+)\.(shared|local)\.ya?ml$/i);
    if (!match) continue;
    const [, envName, scope] = match;
    const raw = await readYamlFile<unknown>(path.join(envDir, file.name));
    const parsedResult = EnvironmentDataSchema.safeParse(raw ?? { name: envName, variables: {} });
    const parsed = parsedResult.success
      ? parsedResult.data
      : { name: envName, variables: {} as Record<string, string> };

    const entry = envMap.get(envName) ?? { shared: {}, local: {} };
    if (scope === 'shared') {
      entry.shared = { ...entry.shared, ...parsed.variables };
    } else {
      entry.local = { ...entry.local, ...parsed.variables };
    }
    envMap.set(envName, entry);
  }

  const results: LoadedEnvironment[] = [];
  for (const [name, data] of envMap.entries()) {
    results.push({
      name,
      shared: data.shared,
      local: data.local,
      merged: { ...data.shared, ...data.local },
    });
  }

  return results.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveWorkspaceConfig(rootDir: string, config: WorkspaceConfig): Promise<void> {
  const parsed = WorkspaceConfigSchema.parse(config);
  await writeYamlFile(getWorkspaceFilePath(rootDir), parsed);
}

export async function saveCollection(rootDir: string, collection: CollectionConfig): Promise<CollectionConfig> {
  const parsed = CollectionConfigSchema.parse({
    ...collection,
    id: sanitizeSegment(collection.id),
  });
  await writeYamlFile(getCollectionFilePath(rootDir, parsed.id), parsed);
  return parsed;
}

export async function saveRequest(rootDir: string, request: RequestSpec): Promise<RequestSpec> {
  const colId = sanitizeSegment(request.collection || 'default');
  const reqId = sanitizeSegment(request.id);
  const parsed = RequestSpecSchema.parse({
    ...request,
    id: reqId,
    collection: colId,
  });

  // Ensure collection metadata exists
  const colFile = getCollectionFilePath(rootDir, colId);
  if (!(await fileExists(colFile))) {
    await saveCollection(rootDir, { id: colId, name: colId });
  }

  await writeYamlFile(getRequestFilePath(rootDir, colId, reqId), parsed);
  return parsed;
}

export async function deleteRequest(
  rootDir: string,
  collectionId: string,
  requestId: string,
): Promise<boolean> {
  const filePath = getRequestFilePath(rootDir, collectionId, requestId);
  try {
    await fs.unlink(filePath);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw err;
  }
}

export async function deleteCollection(rootDir: string, collectionId: string): Promise<boolean> {
  const colDir = getCollectionDir(rootDir, collectionId);
  try {
    await fs.rm(colDir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

export class SecretGuardError extends Error {
  constructor(
    message: string,
    public readonly findings: Array<{ key: string; reason: string }>,
  ) {
    super(message);
    this.name = 'SecretGuardError';
  }
}

export async function saveEnvironment(
  rootDir: string,
  envName: string,
  scope: 'shared' | 'local',
  variables: Record<string, string>,
  options?: { allowSecretsInShared?: boolean },
): Promise<void> {
  const cleanName = sanitizeSegment(envName);

  if (scope === 'shared' && !options?.allowSecretsInShared) {
    const report = checkSharedEnvironmentSecrets(variables);
    if (!report.safe) {
      throw new SecretGuardError(
        `Secret Guard blocked saving sensitive values into "${cleanName}.shared.yaml". Move them to "${cleanName}.local.yaml".`,
        report.findings,
      );
    }
  }

  const payload = EnvironmentDataSchema.parse({
    name: cleanName,
    variables,
  });
  await writeYamlFile(getEnvFilePath(rootDir, cleanName, scope), payload);
}

export async function updateLocalEnvVariable(
  rootDir: string,
  envName: string,
  key: string,
  value: string,
): Promise<void> {
  const cleanName = sanitizeSegment(envName);
  const localPath = getEnvFilePath(rootDir, cleanName, 'local');
  const existing = await readYamlFile<unknown>(localPath);
  const parsed = EnvironmentDataSchema.parse(existing ?? { name: cleanName, variables: {} });
  parsed.variables[key] = value;
  await writeYamlFile(localPath, parsed);
}
