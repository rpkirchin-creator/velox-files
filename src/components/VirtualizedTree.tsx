import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Search, X } from 'lucide-react';
import type { VFSNode, VFSState } from '../types/vfs.ts';
import { isHiddenNode, isSystemNode } from '../vfs/vfsOps.ts';
import { FileIcon } from './FileIcon.tsx';

interface VirtualizedTreeProps {
  vfs: VFSState;
  activeDirId: string;
  showHidden?: boolean;
  showSystem?: boolean;
  expandedMap: Record<string, boolean>;
  onToggleExpand: (dirId: string) => void;
  onExpandAll: (ids: string[]) => void;
  onCollapseAll: () => void;
  onSelectDir: (dirId: string) => void;
  onContextMenuDir: (e: React.MouseEvent, node: VFSNode) => void;
}

interface FlatTreeItem {
  node: VFSNode;
  depth: number;
  hasSubDirs: boolean;
  totalChildCount: number;
}

const ROW_HEIGHT = 28;
const OVERSCAN = 8;

export function VirtualizedTree({
  vfs,
  activeDirId,
  showHidden = false,
  showSystem = false,
  expandedMap,
  onToggleExpand,
  onExpandAll,
  onCollapseAll,
  onSelectDir,
  onContextMenuDir,
}: VirtualizedTreeProps) {
  const [treeFilter, setTreeFilter] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(380);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setViewportHeight(el.clientHeight || 380);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dirChildrenCache = useMemo(() => {
    const map = new Map<string, VFSNode[]>();
    for (const id of Object.keys(vfs.nodes)) {
      const node = vfs.nodes[id];
      if (!node || node.type !== 'dir' || node.trashed) continue;
      const cids = vfs.childrenMap[id] ?? [];
      const subDirs: VFSNode[] = [];
      for (const cid of cids) {
        const child = vfs.nodes[cid];
        if (child && child.type === 'dir' && !child.trashed) {
          if (!showHidden && isHiddenNode(vfs, child)) continue;
          if (!showSystem && isSystemNode(vfs, child)) continue;
          subDirs.push(child);
        }
      }
      subDirs.sort((a, b) => a.name.localeCompare(b.name));
      map.set(id, subDirs);
    }
    return map;
  }, [showHidden, showSystem, vfs]);

  const filterLower = treeFilter.trim().toLowerCase();

  const flatItems = useMemo<FlatTreeItem[]>(() => {
    const out: FlatTreeItem[] = [];

    if (filterLower.length > 0) {
      for (const id of Object.keys(vfs.nodes)) {
        const node = vfs.nodes[id];
        if (!node || node.type !== 'dir' || node.trashed) continue;
        if (!showHidden && isHiddenNode(vfs, node)) continue;
        if (!showSystem && isSystemNode(vfs, node)) continue;
        if (node.name.toLowerCase().includes(filterLower)) {
          const subs = dirChildrenCache.get(id) ?? [];
          out.push({
            node,
            depth: 0,
            hasSubDirs: subs.length > 0,
            totalChildCount: (vfs.childrenMap[id] ?? []).length,
          });
        }
        if (out.length >= 250) break;
      }
      return out;
    }

    const walk = (dirId: string, depth: number) => {
      const node = vfs.nodes[dirId];
      if (!node || node.type !== 'dir' || node.trashed) return;
      const subDirs = dirChildrenCache.get(dirId) ?? [];
      out.push({
        node,
        depth,
        hasSubDirs: subDirs.length > 0,
        totalChildCount: (vfs.childrenMap[dirId] ?? []).length,
      });
      if (expandedMap[dirId] && subDirs.length > 0) {
        for (const sub of subDirs) {
          walk(sub.id, depth + 1);
        }
      }
    };

    walk(vfs.rootId, 0);
    return out;
  }, [dirChildrenCache, expandedMap, filterLower, vfs]);

  const totalHeight = flatItems.length * ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(
    flatItems.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN
  );
  const visibleSlice = flatItems.slice(startIndex, endIndex);

  const handleExpandVisibleBranch = useCallback(() => {
    const ids: string[] = [vfs.rootId, vfs.homeId];
    for (const item of flatItems) {
      if (item.hasSubDirs && item.depth <= 3) {
        ids.push(item.node.id);
      }
    }
    onExpandAll(ids);
  }, [flatItems, onExpandAll, vfs.homeId, vfs.rootId]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const idx = flatItems.findIndex((i) => i.node.id === activeDirId);
    if (idx === -1) return;
    const current = flatItems[idx];

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = flatItems[Math.min(flatItems.length - 1, idx + 1)];
      if (next) onSelectDir(next.node.id);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = flatItems[Math.max(0, idx - 1)];
      if (prev) onSelectDir(prev.node.id);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (current.hasSubDirs && !expandedMap[current.node.id]) {
        onToggleExpand(current.node.id);
      } else if (current.hasSubDirs) {
        const sub = dirChildrenCache.get(current.node.id)?.[0];
        if (sub) onSelectDir(sub.id);
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (expandedMap[current.node.id]) {
        onToggleExpand(current.node.id);
      } else if (current.node.parentId) {
        onSelectDir(current.node.parentId);
      }
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="px-2 pb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
        <span>Directory Tree</span>
        <div className="flex items-center gap-1">
          <span className="font-mono font-normal text-slate-400 dark:text-slate-500 tabular-nums mr-1">
            {flatItems.length}
          </span>
          <button
            type="button"
            title="Expand branch"
            aria-label="Expand directory branch"
            onClick={handleExpandVisibleBranch}
            className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          >
            <ChevronsUpDown className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Collapse all"
            aria-label="Collapse all directories"
            onClick={onCollapseAll}
            className="p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          >
            <ChevronsDownUp className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="px-1.5 pb-2">
        <div className="relative">
          <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={treeFilter}
            onChange={(e) => {
              setTreeFilter(e.target.value);
              setScrollTop(0);
              if (containerRef.current) containerRef.current.scrollTop = 0;
            }}
            placeholder="Filter folders..."
            className="w-full pl-6 pr-6 py-1 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#E95420]"
          />
          {treeFilter && (
            <button
              type="button"
              aria-label="Clear folder filter"
              onClick={() => setTreeFilter('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div
        ref={containerRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="flex-1 overflow-y-auto velox-scroll focus:outline-none"
      >
        <div style={{ height: totalHeight, position: 'relative' }}>
          {visibleSlice.map((item, idx) => {
            const actualIndex = startIndex + idx;
            const { node, depth, hasSubDirs, totalChildCount } = item;
            const isExpanded = Boolean(expandedMap[node.id]);
            const isActive = activeDirId === node.id;

            return (
              <div
                key={node.id}
                style={{
                  position: 'absolute',
                  top: actualIndex * ROW_HEIGHT,
                  left: 0,
                  right: 0,
                  height: ROW_HEIGHT,
                  paddingLeft: `${6 + depth * 14}px`,
                }}
                onClick={() => onSelectDir(node.id)}
                onContextMenu={(e) => onContextMenuDir(e, node)}
                className={`group flex items-center justify-between pr-2 rounded-md cursor-pointer text-[12.5px] transition-colors select-none ${
                  isActive
                    ? 'bg-[#E95420]/10 dark:bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300 font-medium'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
              >
                <div className="flex items-center gap-1 min-w-0 relative">
                  {depth > 0 && (
                    <span
                      aria-hidden="true"
                      style={{ left: -8 }}
                      className="absolute top-0 bottom-0 w-px bg-slate-200/80 dark:bg-slate-700/80"
                    />
                  )}
                  <button
                    type="button"
                    aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (hasSubDirs) onToggleExpand(node.id);
                    }}
                    className={`w-4 h-4 flex items-center justify-center rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 shrink-0 ${
                      hasSubDirs ? 'text-slate-500 dark:text-slate-400' : 'opacity-0 pointer-events-none'
                    }`}
                  >
                    {isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <FileIcon
                    type="dir"
                    name={node.name}
                    expanded={isExpanded}
                    className="w-3.5 h-3.5 shrink-0"
                  />
                  <span className="truncate ml-1">
                    {node.name === '/' ? 'Filesystem (/)' : node.name}
                  </span>
                </div>
                <span className="text-[10.5px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0 ml-1">
                  {totalChildCount}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
