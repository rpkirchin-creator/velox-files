import { useState } from 'react';
import { AlertCircle, CopyPlus, Replace, SkipForward, X } from 'lucide-react';
import type { VFSNode } from '../types/vfs.ts';
import type { ConflictPolicy } from '../vfs/vfsOps.ts';
import { formatBytes, formatTimestamp } from '../vfs/vfsOps.ts';

export interface ActiveConflictPrompt {
  sourceNode: VFSNode;
  existingNode: VFSNode;
  destinationPath: string;
  remainingConflictsEstimate: number;
  resolve: (decision: { policy: ConflictPolicy | 'cancel'; applyToAll: boolean }) => void;
}

interface ConflictModalProps {
  conflict: ActiveConflictPrompt;
}

export function ConflictModal({ conflict }: ConflictModalProps) {
  const [applyToAll, setApplyToAll] = useState(false);

  const choose = (policy: ConflictPolicy | 'cancel') => {
    conflict.resolve({ policy, applyToAll });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              File Conflict in {conflict.destinationPath}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => choose('cancel')}
            aria-label="Cancel transfer"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <p className="text-slate-600 dark:text-slate-400">
            An item named <strong className="font-mono text-slate-900 dark:text-slate-100">{conflict.existingNode.name}</strong>{' '}
            already exists in the destination directory. Choose how to proceed:
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-1">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">Existing Target</div>
              <div className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                {conflict.existingNode.name}
              </div>
              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {conflict.existingNode.type === 'dir' ? 'Directory' : formatBytes(conflict.existingNode.size)}
              </div>
              <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                {formatTimestamp(conflict.existingNode.modifiedAt)}
              </div>
            </div>

            <div className="p-3 rounded-lg border border-[#E95420]/30 bg-[#E95420]/5 dark:bg-[#E95420]/10 space-y-1">
              <div className="text-[11px] font-semibold text-[#C2410C] dark:text-orange-400">Incoming Item</div>
              <div className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                {conflict.sourceNode.name}
              </div>
              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {conflict.sourceNode.type === 'dir' ? 'Directory' : formatBytes(conflict.sourceNode.size)}
              </div>
              <div className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                {formatTimestamp(conflict.sourceNode.modifiedAt)}
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer select-none pt-1">
            <input
              type="checkbox"
              checked={applyToAll}
              onChange={(e) => setApplyToAll(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C] focus:ring-[#E95420]"
            />
            <span>Apply this action to all remaining conflicts in this transfer</span>
          </label>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => choose('cancel')}
            className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 mr-auto"
          >
            Cancel Transfer
          </button>
          <button
            type="button"
            onClick={() => choose('skip')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <SkipForward className="w-3.5 h-3.5" />
            <span>Skip</span>
          </button>
          <button
            type="button"
            onClick={() => choose('keep-both')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <CopyPlus className="w-3.5 h-3.5" />
            <span>Keep Both</span>
          </button>
          <button
            type="button"
            onClick={() => choose('overwrite')}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-[#C2410C] text-white rounded-md hover:bg-[#9A3412] transition-colors"
          >
            <Replace className="w-3.5 h-3.5" />
            <span>Overwrite</span>
          </button>
        </div>
      </div>
    </div>
  );
}
