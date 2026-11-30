import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import permissionsExplanation from '../../Example Break Down of.md?raw';
import type { VFSNode } from '../types/vfs.ts';
import { formatBytes, formatTimestamp } from '../vfs/vfsOps.ts';
import { FileIcon } from './FileIcon.tsx';

interface PropertiesModalProps {
  node: VFSNode | null;
  fullPath: string;
  childCount?: number;
  onClose: () => void;
  onUpdatePermissions: (nodeId: string, nextPerms: string) => void;
}

function permsToOctal(p: string): string {
  const padded = (p + '---------').slice(0, 9);
  let out = '';
  for (let i = 0; i < 9; i += 3) {
    let val = 0;
    if (padded[i] === 'r') val += 4;
    if (padded[i + 1] === 'w') val += 2;
    if (padded[i + 2] === 'x') val += 1;
    out += String(val);
  }
  return out;
}

export function PropertiesModal({
  node,
  fullPath,
  childCount,
  onClose,
  onUpdatePermissions,
}: PropertiesModalProps) {
  const [perms, setPerms] = useState(node?.permissions ?? 'rw-r--r--');
  const [explanationOpen, setExplanationOpen] = useState(false);
  const explainButtonRef = useRef<HTMLButtonElement>(null);

  if (!node) return null;

  const closeExplanation = () => {
    setExplanationOpen(false);
    explainButtonRef.current?.focus();
  };

  const toggleBit = (index: number, char: 'r' | 'w' | 'x') => {
    const arr = (perms + '---------').slice(0, 9).split('');
    arr[index] = arr[index] === char ? '-' : char;
    const next = arr.join('');
    setPerms(next);
    onUpdatePermissions(node.id, next);
  };

  const groups: { label: string; offset: number }[] = [
    { label: 'Owner', offset: 0 },
    { label: 'Group', offset: 3 },
    { label: 'Others', offset: 6 },
  ];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal={explanationOpen ? undefined : true}
        aria-label={`Properties for ${node.name}`}
        aria-hidden={explanationOpen || undefined}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl w-full max-w-xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileIcon type={node.type} ext={node.ext} name={node.name} className="w-5 h-5 shrink-0" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">{node.name}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close properties"
            className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[80vh] overflow-y-auto velox-scroll">
          <dl className="grid grid-cols-[120px_1fr] gap-y-2.5 gap-x-4 text-sm">
            <dt className="text-slate-500 dark:text-slate-400">Location</dt>
            <dd className="font-mono text-xs text-slate-800 dark:text-slate-200 break-all self-center">{fullPath}</dd>

            <dt className="text-slate-500 dark:text-slate-400">Type</dt>
            <dd className="text-slate-900 dark:text-slate-100">
              {node.type === 'dir' ? `Directory (${childCount ?? 0} direct items)` : `${node.ext ? node.ext.toUpperCase() : 'Binary'} File`}
            </dd>

            <dt className="text-slate-500 dark:text-slate-400">Size</dt>
            <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {formatBytes(node.size)} ({node.size.toLocaleString()} bytes)
            </dd>

            <dt className="text-slate-500 dark:text-slate-400">Owner / Group</dt>
            <dd className="font-mono text-xs text-slate-800 dark:text-slate-200 self-center">
              {node.owner}:{node.group}
            </dd>

            <dt className="text-slate-500 dark:text-slate-400">Modified</dt>
            <dd className="font-mono tabular-nums text-xs text-slate-800 dark:text-slate-200 self-center">
              {formatTimestamp(node.modifiedAt)}
            </dd>
          </dl>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-medium text-slate-900 dark:text-slate-100">POSIX Permissions (chmod)</span>
              <span className="font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                0{permsToOctal(perms)} · {node.type === 'dir' ? 'd' : '-'}{perms}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {groups.map((grp) => (
                <div key={grp.label} className="border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">{grp.label}</div>
                  <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
                    {(['r', 'w', 'x'] as const).map((bit, idx) => {
                      const pos = grp.offset + idx;
                      const label = bit === 'r' ? 'Read' : bit === 'w' ? 'Write' : 'Execute';
                      const checked = perms[pos] === bit;
                      return (
                        <label key={bit} className="flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleBit(pos, bit)}
                            className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C] focus:ring-[#E95420]"
                          />
                          <span>{label}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {node.type === 'file' && node.content && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100 mb-2">File Content Preview</div>
              <pre className="bg-slate-950 text-slate-100 rounded-lg p-3.5 text-xs font-mono overflow-x-auto leading-relaxed max-h-52">
                {node.content}
              </pre>
            </div>
          )}
        </div>

        <div className="flex flex-col items-end gap-2 px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
          <button
            ref={explainButtonRef}
            type="button"
            onClick={() => setExplanationOpen(true)}
            className="px-4 py-1.5 text-sm font-medium border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            Explain
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-sm font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white transition-colors"
          >
            Done
          </button>
        </div>
      </div>
      {explanationOpen && (
        <div
          className="fixed inset-0 z-[60] bg-slate-950/45 flex items-center justify-center p-4"
          onMouseDown={(e) => {
            e.stopPropagation();
            if (e.target === e.currentTarget) closeExplanation();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="permissions-explanation-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                closeExplanation();
              } else if (e.key === 'Tab') {
                e.preventDefault();
              }
            }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h3 id="permissions-explanation-title" className="text-base font-semibold">Permissions Explanation</h3>
            </div>
            <div className="p-5 overflow-y-auto velox-scroll">
              <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-slate-700 dark:text-slate-300">{permissionsExplanation}</pre>
            </div>
            <div className="flex justify-end px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
              <button
                type="button"
                autoFocus
                onClick={closeExplanation}
                className="px-4 py-1.5 text-sm font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
