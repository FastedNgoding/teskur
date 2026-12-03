import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from './ui';

function highlightJsonTokens(pretty: string): React.ReactNode[] {
  const tokenRegex =
    /("(?:\\u[\da-fA-F]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = tokenRegex.exec(pretty)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(pretty.slice(lastIndex, match.index));
    }
    const token = match[0];
    let cls = 'text-amber-600 dark:text-amber-300'; // number
    if (token.startsWith('"')) {
      if (token.endsWith(':')) {
        cls = 'text-indigo-600 dark:text-indigo-300 font-medium'; // key
      } else {
        cls = 'text-emerald-600 dark:text-emerald-300'; // string
      }
    } else if (token === 'true' || token === 'false') {
      cls = 'text-sky-600 dark:text-sky-300';
    } else if (token === 'null') {
      cls = 'text-zinc-500 italic';
    }

    nodes.push(
      <span key={keyCounter++} className={cls}>
        {token}
      </span>,
    );
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < pretty.length) {
    nodes.push(pretty.slice(lastIndex));
  }
  return nodes;
}

export function JsonViewer({ text, isJson }: { text: string; isJson: boolean }) {
  const [copied, setCopied] = useState(false);

  const formatted = useMemo(() => {
    if (!isJson) return text;
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }, [text, isJson]);

  const highlighted = useMemo(() => {
    if (!isJson || formatted.length > 100_000) return formatted;
    return highlightJsonTokens(formatted);
  }, [formatted, isJson]);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(formatted);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="relative h-full flex flex-col">
      <div className="absolute right-2 top-2 z-10">
        <Button variant="secondary" size="xs" onClick={handleCopy}>
          {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <pre className="flex-1 overflow-auto p-3 font-mono text-[12px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words">
        {highlighted}
      </pre>
    </div>
  );
}
