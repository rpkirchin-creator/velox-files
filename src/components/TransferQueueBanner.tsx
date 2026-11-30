import { CheckCircle2, Loader2, X } from 'lucide-react';
import { formatBytes } from '../vfs/vfsOps.ts';

export interface TransferJob {
  id: string;
  mode: 'copy' | 'cut';
  currentItemName: string;
  completedItems: number;
  totalItems: number;
  bytesDone: number;
  totalBytes: number;
  destPath: string;
  status: 'running' | 'paused-conflict' | 'done' | 'cancelled';
}

interface TransferQueueBannerProps {
  job: TransferJob | null;
  onCancel: () => void;
  onDismiss: () => void;
}

export function TransferQueueBanner({ job, onCancel, onDismiss }: TransferQueueBannerProps) {
  if (!job) return null;

  const pct =
    job.totalBytes > 0
      ? Math.min(100, Math.round((job.bytesDone / job.totalBytes) * 100))
      : job.totalItems > 0
        ? Math.min(100, Math.round((job.completedItems / job.totalItems) * 100))
        : 100;

  return (
    <div className="px-4 py-2 bg-slate-50 dark:bg-slate-950/80 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        {job.status === 'done' ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
        ) : (
          <Loader2 className="w-4 h-4 text-[#C2410C] dark:text-orange-400 animate-spin shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-medium text-slate-900 dark:text-slate-100">
              {job.status === 'done'
                ? `${job.mode === 'cut' ? 'Moved' : 'Copied'} ${job.completedItems} item(s) to ${job.destPath}`
                : job.status === 'cancelled'
                  ? 'Transfer cancelled'
                  : job.status === 'paused-conflict'
                    ? `Waiting on conflict for ${job.currentItemName}...`
                    : `${job.mode === 'cut' ? 'Moving' : 'Copying'} ${job.currentItemName} (${job.completedItems}/${job.totalItems})`}
            </span>
            <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
              {formatBytes(job.bytesDone)} / {formatBytes(job.totalBytes)} ({pct}%)
            </span>
          </div>
          <div className="mt-1 h-1.5 w-full max-w-md bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              style={{ width: `${pct}%` }}
              className={`h-full transition-all duration-150 ${
                job.status === 'done' ? 'bg-emerald-600' : 'bg-[#C2410C]'
              }`}
            />
          </div>
        </div>
      </div>

      {job.status === 'running' || job.status === 'paused-conflict' ? (
        <button
          type="button"
          onClick={onCancel}
          className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 font-medium shrink-0"
        >
          Cancel
        </button>
      ) : (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss transfer banner"
          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
