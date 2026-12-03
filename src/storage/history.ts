import fs from 'node:fs/promises';
import path from 'node:path';
import type { ExecutionResult } from '../types/index.js';
import { getHistoryDir } from './paths.js';

const MAX_HISTORY_ITEMS = 250;

export async function appendHistory(rootDir: string, result: ExecutionResult): Promise<void> {
  const historyDir = getHistoryDir(rootDir);
  await fs.mkdir(historyDir, { recursive: true });

  const safeTime = result.timestamp.replace(/[:.]/g, '-');
  const filename = `${safeTime}_${result.id}.json`;
  await fs.writeFile(path.join(historyDir, filename), JSON.stringify(result, null, 2), 'utf8');

  // Prune old history files beyond MAX_HISTORY_ITEMS
  const files = (await fs.readdir(historyDir))
    .filter((f) => f.endsWith('.json'))
    .sort();
  if (files.length > MAX_HISTORY_ITEMS) {
    const toRemove = files.slice(0, files.length - MAX_HISTORY_ITEMS);
    await Promise.all(toRemove.map((f) => fs.unlink(path.join(historyDir, f)).catch(() => {})));
  }
}

export async function listHistory(
  rootDir: string,
  filters?: { requestId?: string; environment?: string; limit?: number },
): Promise<ExecutionResult[]> {
  const historyDir = getHistoryDir(rootDir);
  let files: string[];
  try {
    files = (await fs.readdir(historyDir))
      .filter((f) => f.endsWith('.json'))
      .sort()
      .reverse();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }

  const results: ExecutionResult[] = [];
  const limit = filters?.limit ?? 100;

  for (const file of files) {
    if (results.length >= limit) break;
    try {
      const raw = await fs.readFile(path.join(historyDir, file), 'utf8');
      const parsed = JSON.parse(raw) as ExecutionResult;
      if (filters?.requestId && parsed.requestId !== filters.requestId) continue;
      if (filters?.environment && parsed.environment !== filters.environment) continue;
      results.push(parsed);
    } catch {
      // Ignore corrupt entry
    }
  }

  return results;
}

export async function getHistoryEntry(rootDir: string, id: string): Promise<ExecutionResult | null> {
  const historyDir = getHistoryDir(rootDir);
  let files: string[];
  try {
    files = await fs.readdir(historyDir);
  } catch {
    return null;
  }

  const match = files.find((f) => f.endsWith(`_${id}.json`) || f === `${id}.json`);
  if (!match) return null;

  const raw = await fs.readFile(path.join(historyDir, match), 'utf8');
  return JSON.parse(raw) as ExecutionResult;
}

export async function clearHistory(rootDir: string): Promise<void> {
  const historyDir = getHistoryDir(rootDir);
  await fs.rm(historyDir, { recursive: true, force: true });
}
