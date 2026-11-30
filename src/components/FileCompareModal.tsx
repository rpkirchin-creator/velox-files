import { useMemo, useState } from 'react';
import { Columns2, FileDiff, List, X } from 'lucide-react';
import type { VFSNode } from '../types/vfs.ts';
import { computeNodeFingerprint, formatBytes, formatTimestamp } from '../vfs/vfsOps.ts';

interface FileCompareModalProps {
  leftNode: VFSNode;
  rightNode: VFSNode;
  leftPath: string;
  rightPath: string;
  onClose: () => void;
}

interface DiffLine {
  kind: 'same' | 'add' | 'del';
  leftNo: number | null;
  rightNo: number | null;
  text: string;
}

function computeLineDiff(leftText: string, rightText: string): DiffLine[] {
  const a = leftText.split(/\r?\n/);
  const b = rightText.split(/\r?\n/);
  const m = a.length;
  const n = b.length;

  // Guard LCS DP for very large synthetic texts
  if (m * n > 250000) {
    const out: DiffLine[] = [];
    const maxLen = Math.max(m, n);
    for (let i = 0; i < maxLen; i++) {
      if (i < m && i < n && a[i] === b[i]) {
        out.push({ kind: 'same', leftNo: i + 1, rightNo: i + 1, text: a[i] });
      } else {
        if (i < m) out.push({ kind: 'del', leftNo: i + 1, rightNo: null, text: a[i] });
        if (i < n) out.push({ kind: 'add', leftNo: null, rightNo: i + 1, text: b[i] });
      }
    }
    return out;
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = 1 + dp[i + 1][j + 1];
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', leftNo: i + 1, rightNo: j + 1, text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'del', leftNo: i + 1, rightNo: null, text: a[i] });
      i++;
    } else {
      out.push({ kind: 'add', leftNo: null, rightNo: j + 1, text: b[j] });
      j++;
    }
  }
  while (i < m) {
    out.push({ kind: 'del', leftNo: i + 1, rightNo: null, text: a[i] });
    i++;
  }
  while (j < n) {
    out.push({ kind: 'add', leftNo: null, rightNo: j + 1, text: b[j] });
    j++;
  }
  return out;
}

export function FileCompareModal({
  leftNode,
  rightNode,
  leftPath,
  rightPath,
  onClose,
}: FileCompareModalProps) {
  const [layout, setLayout] = useState<'unified' | 'side-by-side'>('side-by-side');

  const leftText =
    leftNode.content ?? `[Binary or metadata entry: ${leftNode.name} · ${formatBytes(leftNode.size)}]`;
  const rightText =
    rightNode.content ?? `[Binary or metadata entry: ${rightNode.name} · ${formatBytes(rightNode.size)}]`;

  const leftHash = useMemo(() => computeNodeFingerprint(leftNode), [leftNode]);
  const rightHash = useMemo(() => computeNodeFingerprint(rightNode), [rightNode]);
  const diffLines = useMemo(() => computeLineDiff(leftText, rightText), [leftText, rightText]);

  const stats = useMemo(() => {
    let added = 0;
    let removed = 0;
    let same = 0;
    for (const line of diffLines) {
      if (line.kind === 'add') added++;
      else if (line.kind === 'del') removed++;
      else same++;
    }
    return { added, removed, same, identical: added === 0 && removed === 0 && leftNode.size === rightNode.size };
  }, [diffLines, leftNode.size, rightNode.size]);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileDiff className="w-4 h-4 text-[#C2410C] dark:text-orange-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              File Compare: {leftNode.name} vs {rightNode.name}
            </h3>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
              {stats.identical ? (
                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">Byte-identical</span>
              ) : (
                <>
                  <span className="text-emerald-700 dark:text-emerald-400">+{stats.added} added</span>
                  <span className="text-red-600 dark:text-red-400">-{stats.removed} removed</span>
                </>
              )}
            </div>

            <div className="flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => setLayout('side-by-side')}
                className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  layout === 'side-by-side'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                <span>Side-by-Side</span>
              </button>
              <button
                type="button"
                onClick={() => setLayout('unified')}
                className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  layout === 'unified'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>Unified</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close file compare"
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Metadata Bar */}
        <div className="grid grid-cols-1 md:grid-cols-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 text-xs">
          <div className="px-4 py-2.5 border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 space-y-0.5 min-w-0">
            <div className="font-mono text-slate-800 dark:text-slate-200 truncate font-medium">{leftPath}</div>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
              <span>{formatBytes(leftNode.size)}</span>
              <span>{formatTimestamp(leftNode.modifiedAt)}</span>
              <span>-{leftNode.permissions}</span>
              <span>digest:{leftHash}</span>
            </div>
          </div>
          <div className="px-4 py-2.5 space-y-0.5 min-w-0">
            <div className="font-mono text-slate-800 dark:text-slate-200 truncate font-medium">{rightPath}</div>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
              <span>{formatBytes(rightNode.size)}</span>
              <span>{formatTimestamp(rightNode.modifiedAt)}</span>
              <span>-{rightNode.permissions}</span>
              <span>digest:{rightHash}</span>
            </div>
          </div>
        </div>

        {/* Diff Body */}
        <div className="flex-1 overflow-auto velox-scroll bg-white dark:bg-slate-950 font-mono text-xs leading-relaxed">
          {layout === 'unified' ? (
            <table className="w-full border-collapse">
              <tbody>
                {diffLines.map((line, i) => (
                  <tr
                    key={i}
                    className={
                      line.kind === 'add'
                        ? 'bg-emerald-50 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200'
                        : line.kind === 'del'
                          ? 'bg-red-50 dark:bg-red-950/35 text-red-900 dark:text-red-200'
                          : 'text-slate-700 dark:text-slate-300'
                    }
                  >
                    <td className="w-10 px-2 py-0.5 text-right text-slate-400 dark:text-slate-600 select-none border-r border-slate-100 dark:border-slate-800">
                      {line.leftNo ?? ''}
                    </td>
                    <td className="w-10 px-2 py-0.5 text-right text-slate-400 dark:text-slate-600 select-none border-r border-slate-100 dark:border-slate-800">
                      {line.rightNo ?? ''}
                    </td>
                    <td className="w-6 px-2 py-0.5 text-center select-none font-bold">
                      {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}
                    </td>
                    <td className="px-3 py-0.5 whitespace-pre-wrap break-all">{line.text || ' '}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="min-w-[680px]">
              {diffLines.map((line, i) => (
                <div
                  key={i}
                  className="grid grid-cols-2 border-b border-slate-100/80 dark:border-slate-900"
                >
                  <div
                    className={`flex border-r border-slate-200 dark:border-slate-800 ${
                      line.kind === 'del'
                        ? 'bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
                        : line.kind === 'add'
                          ? 'bg-slate-50/70 dark:bg-slate-900/40 text-slate-400'
                          : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="w-10 shrink-0 px-2 py-0.5 text-right text-slate-400 dark:text-slate-600 select-none border-r border-slate-100 dark:border-slate-800">
                      {line.leftNo ?? ''}
                    </span>
                    <span className="px-3 py-0.5 whitespace-pre-wrap break-all flex-1">
                      {line.kind === 'add' ? '' : line.text || ' '}
                    </span>
                  </div>

                  <div
                    className={`flex ${
                      line.kind === 'add'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                        : line.kind === 'del'
                          ? 'bg-slate-50/70 dark:bg-slate-900/40 text-slate-400'
                          : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="w-10 shrink-0 px-2 py-0.5 text-right text-slate-400 dark:text-slate-600 select-none border-r border-slate-100 dark:border-slate-800">
                      {line.rightNo ?? ''}
                    </span>
                    <span className="px-3 py-0.5 whitespace-pre-wrap break-all flex-1">
                      {line.kind === 'del' ? '' : line.text || ' '}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
