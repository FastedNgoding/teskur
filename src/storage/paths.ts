import path from 'node:path';

export const TESKUR_DIR = '.teskur';
export const WORKSPACE_FILE = 'workspace.yaml';
export const COLLECTIONS_DIR = 'collections';
export const COLLECTION_FILE = 'collection.yaml';
export const ENVIRONMENTS_DIR = 'environments';
export const HISTORY_DIR = 'history';

export function getTeskurDir(rootDir: string): string {
  return path.join(rootDir, TESKUR_DIR);
}

export function getWorkspaceFilePath(rootDir: string): string {
  return path.join(getTeskurDir(rootDir), WORKSPACE_FILE);
}

export function getCollectionsDir(rootDir: string): string {
  return path.join(getTeskurDir(rootDir), COLLECTIONS_DIR);
}

export function getCollectionDir(rootDir: string, collectionId: string): string {
  return path.join(getCollectionsDir(rootDir), sanitizeSegment(collectionId));
}

export function getCollectionFilePath(rootDir: string, collectionId: string): string {
  return path.join(getCollectionDir(rootDir, collectionId), COLLECTION_FILE);
}

export function getRequestFilePath(rootDir: string, collectionId: string, requestId: string): string {
  return path.join(getCollectionDir(rootDir, collectionId), `${sanitizeSegment(requestId)}.yaml`);
}

export function getEnvironmentsDir(rootDir: string): string {
  return path.join(getTeskurDir(rootDir), ENVIRONMENTS_DIR);
}

export function getEnvFilePath(rootDir: string, envName: string, scope: 'shared' | 'local'): string {
  return path.join(getEnvironmentsDir(rootDir), `${sanitizeSegment(envName)}.${scope}.yaml`);
}

export function getHistoryDir(rootDir: string): string {
  return path.join(getTeskurDir(rootDir), HISTORY_DIR);
}

export function sanitizeSegment(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'default';
}
