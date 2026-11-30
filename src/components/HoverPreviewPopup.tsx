import type { VFSNode, VFSState } from '../types/vfs.ts';
import { formatBytes, formatTimestamp, getNodePath } from '../vfs/vfsOps.ts';
import { FileIcon } from './FileIcon.tsx';

export interface HoveredPreviewState {
  node: VFSNode;
  x: number;
  y: number;
}

interface HoverPreviewPopupProps {
  hovered: HoveredPreviewState | null;
  vfs: VFSState;
}

export function HoverPreviewPopup({ hovered, vfs }: HoverPreviewPopupProps) {
  if (!hovered) return null;
  const { node, x, y } = hovered;
  const width = 340;
  const estimatedHeight = 250;
  const left = Math.min(x + 16, window.innerWidth - width - 16);
  const top = Math.min(y + 16, window.innerHeight - estimatedHeight - 16);

  const fullPath = getNodePath(vfs, node.id);
  const childNodes =
    node.type === 'dir'
      ? (vfs.childrenMap[node.id] ?? [])
          .slice(0, 6)
          .map((cid) => vfs.nodes[cid])
          .filter(Boolean)
      : [];
  const totalDirChildren = node.type === 'dir' ? (vfs.childrenMap[node.id] ?? []).length : 0;

  const contentLines = node.content ? node.content.split('\n').slice(0, 12).join('\n') : null;

  return (
    <div
      style={{ left: Math.max(12, left), top: Math.max(12, top), width }}
      className="pointer-events-none fixed z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl overflow-hidden"
    >
      <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center gap-2.5">
        <FileIcon type={node.type} ext={node.ext} name={node.name} className="w-4 h-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{node.name}</div>
          <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400 truncate">{fullPath}</div>
        </div>
      </div>

      <div className="p-3 space-y-2.5">
        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
          <span>
            {node.type === 'dir' ? 'd' : '-'}
            {node.permissions}
          </span>
          <span>{node.type === 'dir' ? `${totalDirChildren} items` : formatBytes(node.size)}</span>
          <span>{formatTimestamp(node.modifiedAt)}</span>
        </div>

        {node.type === 'dir' ? (
          <div className="border-t border-slate-100 dark:border-slate-800 pt-2 space-y-1">
            {childNodes.length === 0 ? (
              <div className="text-[11px] text-slate-400 italic">Empty directory</div>
            ) : (
              <>
                {childNodes.map((child) => (
                  <div key={child.id} className="flex items-center justify-between text-[11px] text-slate-700 dark:text-slate-300">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <FileIcon type={child.type} ext={child.ext} name={child.name} className="w-3 h-3 shrink-0" />
                      <span className="truncate">{child.name}</span>
                    </span>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0 ml-2">
                      {child.type === 'dir' ? 'dir' : formatBytes(child.size)}
                    </span>
                  </div>
                ))}
                {totalDirChildren > 6 && (
                  <div className="text-[10.5px] text-slate-400 font-mono">
                    +{totalDirChildren - 6} more entries
                  </div>
                )}
              </>
            )}
          </div>
        ) : contentLines ? (
          <pre className="bg-slate-950 text-slate-200 rounded-md p-2.5 text-[10.5px] font-mono leading-relaxed overflow-hidden max-h-40 whitespace-pre-wrap break-all">
            {contentLines}
          </pre>
        ) : (
          <div className="border-t border-slate-100 dark:border-slate-800 pt-2 text-[11px] text-slate-500 dark:text-slate-400">
            {node.ext ? `${node.ext.toUpperCase()} binary asset` : 'Binary file'} · Owner {node.owner}:{node.group}
          </div>
        )}
      </div>
    </div>
  );
}
