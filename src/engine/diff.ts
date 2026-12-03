import type { DiffLine, ExecutionResult, JsonDiffEntry, ResponseDiffResult } from '../types/index.js';

function formatBodyForDiff(body: string, isJson: boolean): string {
  if (!isJson) return body;
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

export function diffJsonValues(
  left: unknown,
  right: unknown,
  basePath = '$',
): JsonDiffEntry[] {
  const entries: JsonDiffEntry[] = [];

  if (left === right) return entries;

  if (
    typeof left !== typeof right ||
    left === null ||
    right === null ||
    typeof left !== 'object' ||
    typeof right !== 'object' ||
    Array.isArray(left) !== Array.isArray(right)
  ) {
    entries.push({ path: basePath, kind: 'changed', left, right });
    return entries;
  }

  if (Array.isArray(left) && Array.isArray(right)) {
    const maxLen = Math.max(left.length, right.length);
    for (let i = 0; i < maxLen; i++) {
      const childPath = `${basePath}[${i}]`;
      if (i >= left.length) {
        entries.push({ path: childPath, kind: 'added', right: right[i] });
      } else if (i >= right.length) {
        entries.push({ path: childPath, kind: 'removed', left: left[i] });
      } else {
        entries.push(...diffJsonValues(left[i], right[i], childPath));
      }
    }
    return entries;
  }

  const leftObj = left as Record<string, unknown>;
  const rightObj = right as Record<string, unknown>;
  const allKeys = new Set([...Object.keys(leftObj), ...Object.keys(rightObj)]);

  for (const key of Array.from(allKeys).sort()) {
    const childPath = `${basePath}.${key}`;
    if (!(key in leftObj)) {
      entries.push({ path: childPath, kind: 'added', right: rightObj[key] });
    } else if (!(key in rightObj)) {
      entries.push({ path: childPath, kind: 'removed', left: leftObj[key] });
    } else {
      entries.push(...diffJsonValues(leftObj[key], rightObj[key], childPath));
    }
  }

  return entries;
}

export function computeLineDiff(leftText: string, rightText: string): DiffLine[] {
  const leftLines = leftText.split(/\r?\n/);
  const rightLines = rightText.split(/\r?\n/);

  const m = leftLines.length;
  const n = rightLines.length;

  // Guard for very large payloads: fall back to simple prefix/suffix line comparison
  if (m * n > 250000) {
    const result: DiffLine[] = [];
    const maxLen = Math.max(m, n);
    for (let i = 0; i < maxLen; i++) {
      const l = leftLines[i];
      const r = rightLines[i];
      if (l === r && l !== undefined) {
        result.push({ type: 'equal', text: l, leftLine: i + 1, rightLine: i + 1 });
      } else {
        if (l !== undefined) result.push({ type: 'removed', text: l, leftLine: i + 1 });
        if (r !== undefined) result.push({ type: 'added', text: r, rightLine: i + 1 });
      }
    }
    return result;
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (leftLines[i] === rightLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (leftLines[i] === rightLines[j]) {
      lines.push({ type: 'equal', text: leftLines[i], leftLine: i + 1, rightLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'removed', text: leftLines[i], leftLine: i + 1 });
      i++;
    } else {
      lines.push({ type: 'added', text: rightLines[j], rightLine: j + 1 });
      j++;
    }
  }
  while (i < m) {
    lines.push({ type: 'removed', text: leftLines[i], leftLine: i + 1 });
    i++;
  }
  while (j < n) {
    lines.push({ type: 'added', text: rightLines[j], rightLine: j + 1 });
    j++;
  }

  return lines;
}

export function diffResponses(left: ExecutionResult, right: ExecutionResult): ResponseDiffResult {
  const headerKeys = new Set([
    ...Object.keys(left.response.headers),
    ...Object.keys(right.response.headers),
  ]);
  const headerDiffs: Array<{ key: string; left?: string; right?: string }> = [];
  for (const key of Array.from(headerKeys).sort()) {
    const lv = left.response.headers[key];
    const rv = right.response.headers[key];
    if (lv !== rv) {
      headerDiffs.push({ key, left: lv, right: rv });
    }
  }

  let jsonDiffs: JsonDiffEntry[] = [];
  if (left.response.isJson && right.response.isJson) {
    try {
      const lJson = JSON.parse(left.response.body);
      const rJson = JSON.parse(right.response.body);
      jsonDiffs = diffJsonValues(lJson, rJson);
    } catch {
      jsonDiffs = [];
    }
  }

  const leftFormatted = formatBodyForDiff(left.response.body, left.response.isJson);
  const rightFormatted = formatBodyForDiff(right.response.body, right.response.isJson);

  return {
    leftId: left.id,
    rightId: right.id,
    statusChanged: left.response.status !== right.response.status,
    leftStatus: left.response.status,
    rightStatus: right.response.status,
    durationDeltaMs: Math.round(right.response.durationMs - left.response.durationMs),
    headerDiffs,
    jsonDiffs,
    lineDiff: computeLineDiff(leftFormatted, rightFormatted),
  };
}
