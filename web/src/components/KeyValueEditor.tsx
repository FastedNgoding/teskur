import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { KeyValueItem } from '../types';
import { Button, Checkbox, CustomSelect, Input } from './ui';

export function KeyValueEditor({
  items,
  onChange,
  keyPlaceholder = 'Key',
  valuePlaceholder = 'Value (supports {{VAR}})',
  allowFileType = false,
}: {
  items: KeyValueItem[];
  onChange: (next: KeyValueItem[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  allowFileType?: boolean;
}) {
  const updateRow = (index: number, patch: Partial<KeyValueItem>) => {
    const next = items.map((item, i) => (i === index ? { ...item, ...patch } : item));
    onChange(next);
  };

  const addRow = () => {
    onChange([...items, { key: '', value: '', enabled: true, type: 'text' }]);
  };

  const removeRow = (index: number) => {
    onChange(items.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-2">
      {items.length > 0 && (
        <div className="rounded-xl border border-[var(--border-subtle)] overflow-visible bg-[var(--bg-surface)] shadow-2xs">
          <div className="grid grid-cols-[36px_1fr_1fr_36px] items-center bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border-subtle)] rounded-t-xl">
            <span />
            <span className="px-1.5">Key</span>
            <span className="px-1.5">Value</span>
            <span />
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            {items.map((item, idx) => (
              <div
                key={idx}
                className="grid grid-cols-[36px_1fr_1fr_36px] items-center gap-1.5 px-2.5 py-1.5 hover:bg-[var(--bg-subtle)]/70 transition-colors"
              >
                <div className="flex justify-center">
                  <Checkbox
                    checked={item.enabled}
                    onChange={(enabled) => updateRow(idx, { enabled })}
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <Input
                    value={item.key}
                    onChange={(e) => updateRow(idx, { key: e.target.value })}
                    placeholder={keyPlaceholder}
                    className="font-mono text-[11px] h-7 border-transparent bg-transparent focus:bg-[var(--bg-surface)] focus:border-[var(--accent)]"
                  />
                  {allowFileType && (
                    <CustomSelect
                      compact
                      value={item.type ?? 'text'}
                      onChange={(val) => updateRow(idx, { type: val as 'text' | 'file' })}
                      options={[
                        { value: 'text', label: 'Text' },
                        { value: 'file', label: 'File' },
                      ]}
                      className="w-20 shrink-0"
                    />
                  )}
                </div>
                {allowFileType && item.type === 'file' ? (
                  <Input
                    value={item.filePath ?? ''}
                    onChange={(e) => updateRow(idx, { filePath: e.target.value })}
                    placeholder="./path/to/file.png"
                    className="font-mono text-[11px] h-7 border-transparent bg-transparent focus:bg-[var(--bg-surface)] focus:border-[var(--accent)]"
                  />
                ) : (
                  <Input
                    value={item.value}
                    onChange={(e) => updateRow(idx, { value: e.target.value })}
                    placeholder={valuePlaceholder}
                    className="font-mono text-[11px] h-7 border-transparent bg-transparent focus:bg-[var(--bg-surface)] focus:border-[var(--accent)]"
                  />
                )}
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => removeRow(idx)}
                  className="h-6 w-6 p-0 text-[var(--text-muted)] hover:text-rose-500 justify-self-center"
                  title="Remove row"
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
      <Button variant="secondary" size="xs" onClick={addRow} className="text-[var(--text-secondary)]">
        <Plus className="h-3 w-3" />
        Add row
      </Button>
    </div>
  );
}
