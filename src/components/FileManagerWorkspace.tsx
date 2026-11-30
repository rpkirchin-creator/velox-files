import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Columns2,
  Edit3,
  Eye,
  EyeOff,
  FileDiff,
  FileKey2,
  FolderPlus,
  Keyboard,
  LayoutGrid,
  ListTree,
  Moon,
  Pause,
  Play,
  Plus,
  Replace,
  Search,
  Shield,
  SlidersHorizontal,
  Square,
  Sun,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  formatShortcutLabel,
  hasModifierOrFunctionKey,
  loadShortcuts,
  matchesShortcut,
  saveShortcuts,
  type ShortcutMap,
} from '../shortcuts/shortcutRegistry.ts';
import type {
  DateModifiedFilter,
  FileCategoryFilter,
  SearchHit,
  SizeRangeFilter,
  VFSNode,
  VFSState,
} from '../types/vfs.ts';
import { TrigramSearchIndex } from '../vfs/trigramIndex.ts';
import {
  applyPasteStep,
  bulkRenameEntries,
  compressEntries,
  createEntry,
  deletePermanently,
  executeNautilusScript,
  extractArchive,
  findPasteConflict,
  formatBytes,
  formatTimestamp,
  getAncestors,
  getDotHiddenNames,
  getNodePath,
  isHiddenNode,
  isSystemNode,
  listNautilusScripts,
  moveToTrash,
  pasteEntries,
  renameEntry,
  resolvePathToId,
  restoreFromTrash,
  updatePermissions,
  type ConflictPolicy,
} from '../vfs/vfsOps.ts';
import { BulkRenameModal } from './BulkRenameModal.tsx';
import { ConflictModal, type ActiveConflictPrompt } from './ConflictModal.tsx';
import { ContextMenu, type ContextMenuState } from './ContextMenu.tsx';
import { EmailToModal } from './EmailToModal.tsx';
import { FileCompareModal } from './FileCompareModal.tsx';
import { FileIcon } from './FileIcon.tsx';
import { HoverPreviewPopup, type HoveredPreviewState } from './HoverPreviewPopup.tsx';
import { KryptLockModal, type KryptLockModalTab } from './KryptLockModal.tsx';
import { PropertiesModal } from './PropertiesModal.tsx';
import { ShortcutManagerModal } from './ShortcutManagerModal.tsx';
import { TerminalDrawer } from './TerminalDrawer.tsx';
import { TransferQueueBanner, type TransferJob } from './TransferQueueBanner.tsx';
import { VirtualizedTree } from './VirtualizedTree.tsx';

interface FileManagerWorkspaceProps {
  vfs: VFSState;
  onUpdateVfs: (next: VFSState) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  kryptLockOpenSignal?: boolean;
  onConsumeKryptLockSignal?: () => void;
  placeJumpTarget?: { id: string; nonce: number } | null;
  onConsumePlaceJump?: () => void;
}

interface TabEntry {
  id: string;
  history: string[];
  cursor: number;
}

type SortKey = 'name' | 'size' | 'permissions' | 'modified';
type IndexerStatus = 'active' | 'paused' | 'stopped';
type PaneSide = 'left' | 'right';

interface FlattenedRow {
  node: VFSNode;
  depth: number;
  hasChildDirs: boolean;
  childCount: number;
}

const TABLE_ROW_HEIGHT = 36;
const TABLE_OVERSCAN = 10;

export function FileManagerWorkspace({
  vfs,
  onUpdateVfs,
  theme,
  onToggleTheme,
  kryptLockOpenSignal,
  onConsumeKryptLockSignal,
  placeJumpTarget,
  onConsumePlaceJump,
}: FileManagerWorkspaceProps) {
  const [tabs, setTabs] = useState<TabEntry[]>([
    { id: 'tab-1', history: ['dir-projects'], cursor: 0 },
  ]);
  const [activeTabId, setActiveTabId] = useState('tab-1');

  // Dual-pane Split View (F3)
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [activePane, setActivePane] = useState<PaneSide>('left');
  const [rightTab, setRightTab] = useState<TabEntry>({
    id: 'pane-right',
    history: ['dir-documents'],
    cursor: 0,
  });

  // Hidden & System files toggles
  const [showHidden, setShowHidden] = useState(false);
  const [showSystem, setShowSystem] = useState(false);

  const [viewMode, setViewMode] = useState<'tree' | 'grid'>('tree');
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortAsc, setSortAsc] = useState(true);

  const [sidebarExpanded, setSidebarExpanded] = useState<Record<string, boolean>>({
    root: true,
    n1: true,
    'home-bernie': true,
    'dir-projects': true,
  });
  const [tableExpanded, setTableExpanded] = useState<Record<string, boolean>>({});
  const [rightTableExpanded, setRightTableExpanded] = useState<Record<string, boolean>>({});
  const [tableScrollTop, setTableScrollTop] = useState(0);
  const [tableViewportHeight, setTableViewportHeight] = useState(500);

  const [leftSelectedIds, setLeftSelectedIds] = useState<string[]>([]);
  const [rightSelectedIds, setRightSelectedIds] = useState<string[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [clipboard, setClipboard] = useState<{ mode: 'copy' | 'cut'; ids: string[] } | null>(null);

  const [editingPath, setEditingPath] = useState<PaneSide | null>(null);
  const [pathDraft, setPathDraft] = useState('');

  // Indexer process controls (Active / Paused / Stopped)
  const [indexerStatus, setIndexerStatus] = useState<IndexerStatus>('active');
  const [pendingIndexCount, setPendingIndexCount] = useState(0);
  const [indexedVfsSnapshot, setIndexedVfsSnapshot] = useState<VFSState>(vfs);

  // Real-time search & advanced filters
  const [searchQuery, setSearchQuery] = useState('');
  const [searchScope, setSearchScope] = useState<'current' | 'all'>('all');
  const [indexContentEnabled, setIndexContentEnabled] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [fileTypeFilter, setFileTypeFilter] = useState<FileCategoryFilter>('all');
  const [dateFilter, setDateFilter] = useState<DateModifiedFilter>('any');
  const [sizeFilter, setSizeFilter] = useState<SizeRangeFilter>('any');
  const [activeSearchIdx, setActiveSearchIdx] = useState(0);

  // Hover mini popup preview toggle
  const [hoverPreviewEnabled, setHoverPreviewEnabled] = useState(true);
  const [hoveredPreview, setHoveredPreview] = useState<HoveredPreviewState | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  // Async Transfer Queue + Conflict Resolution
  const [transferJob, setTransferJob] = useState<TransferJob | null>(null);
  const [activeConflict, setActiveConflict] = useState<ActiveConflictPrompt | null>(null);
  const transferCancelRef = useRef(false);
  const vfsRef = useRef(vfs);
  vfsRef.current = vfs;

  // Bulk Rename, File Compare, Keyboard Shortcut Manager & KryptLock modals
  const [bulkRenameOpen, setBulkRenameOpen] = useState(false);
  const [comparePair, setComparePair] = useState<[VFSNode, VFSNode] | null>(null);
  const [shortcuts, setShortcuts] = useState<ShortcutMap>(() => loadShortcuts());
  const [shortcutManagerOpen, setShortcutManagerOpen] = useState(false);
  const [kryptLockTab, setKryptLockTab] = useState<KryptLockModalTab | null>(null);

  useEffect(() => {
    if (kryptLockOpenSignal) {
      setKryptLockTab('bridge');
      onConsumeKryptLockSignal?.();
    }
  }, [kryptLockOpenSignal, onConsumeKryptLockSignal]);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [propertiesNodeId, setPropertiesNodeId] = useState<string | null>(null);
  const [emailTargetIds, setEmailTargetIds] = useState<string[] | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalCwdId, setTerminalCwdId] = useState<string>('dir-projects');
  const [toast, setToast] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pathInputRef = useRef<HTMLInputElement | null>(null);
  const tableContainerRef = useRef<HTMLDivElement | null>(null);

  const activeTab = tabs.find((t) => t.id === activeTabId) ?? tabs[0];
  const leftDirId = activeTab.history[activeTab.cursor] ?? vfs.homeId;
  const rightDirId = rightTab.history[rightTab.cursor] ?? vfs.homeId;

  const currentTab = splitEnabled && activePane === 'right' ? rightTab : activeTab;
  const currentDirId = splitEnabled && activePane === 'right' ? rightDirId : leftDirId;
  const currentDir = vfs.nodes[currentDirId] ?? vfs.nodes[vfs.homeId];
  const otherDirId = splitEnabled ? (activePane === 'left' ? rightDirId : leftDirId) : leftDirId;
  const currentPath = getNodePath(vfs, currentDir.id);
  const inTrash = currentDir.id === vfs.trashId;

  const selectedIds = splitEnabled && activePane === 'right' ? rightSelectedIds : leftSelectedIds;
  const setSelectedIds = useCallback(
    (updater: string[] | ((prev: string[]) => string[])) => {
      if (splitEnabled && activePane === 'right') {
        setRightSelectedIds(updater);
      } else {
        setLeftSelectedIds(updater);
      }
    },
    [activePane, splitEnabled]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const el = tableContainerRef.current;
    if (!el) return;
    const update = () => setTableViewportHeight(el.clientHeight || 500);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode, splitEnabled]);

  // Synchronize index snapshot only when Indexer is Active
  useEffect(() => {
    if (indexerStatus === 'active') {
      setIndexedVfsSnapshot(vfs);
      setPendingIndexCount(0);
    } else if (indexerStatus === 'paused') {
      setPendingIndexCount((c) => c + 1);
    }
  }, [vfs, indexerStatus]);

  const searchIndex = useMemo(() => {
    const idx = new TrigramSearchIndex();
    if (indexerStatus !== 'stopped') {
      idx.rebuildFromState(indexedVfsSnapshot);
    }
    return idx;
  }, [indexedVfsSnapshot, indexerStatus]);

  const handlePauseIndexer = () => {
    if (indexerStatus === 'paused') {
      setIndexerStatus('active');
      setIndexedVfsSnapshot(vfs);
      setPendingIndexCount(0);
      showToast('SQLite trigram indexer resumed');
    } else {
      setIndexerStatus('paused');
      showToast('SQLite trigram indexer paused');
    }
  };

  const handleStopIndexer = () => {
    if (indexerStatus === 'stopped') {
      setIndexerStatus('active');
      setIndexedVfsSnapshot(vfs);
      setPendingIndexCount(0);
      showToast('SQLite trigram indexer started');
    } else {
      setIndexerStatus('stopped');
      setPendingIndexCount(0);
      showToast('SQLite trigram indexer stopped (index unloaded)');
    }
  };

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const handleItemHoverEnter = useCallback(
    (e: React.MouseEvent, node: VFSNode) => {
      clearHoverTimer();
      if (!hoverPreviewEnabled || contextMenu) return;
      const clientX = e.clientX;
      const clientY = e.clientY;
      hoverTimerRef.current = window.setTimeout(() => {
        setHoveredPreview({ node, x: clientX, y: clientY });
      }, 150);
    },
    [clearHoverTimer, contextMenu, hoverPreviewEnabled]
  );

  const handleItemHoverMove = useCallback(
    (e: React.MouseEvent, node: VFSNode) => {
      if (!hoverPreviewEnabled || contextMenu) return;
      setHoveredPreview((prev) =>
        prev && prev.node.id === node.id ? { node, x: e.clientX, y: e.clientY } : prev
      );
    },
    [contextMenu, hoverPreviewEnabled]
  );

  const handleItemHoverLeave = useCallback(() => {
    clearHoverTimer();
    setHoveredPreview(null);
  }, [clearHoverTimer]);

  useEffect(() => {
    if (!hoverPreviewEnabled || contextMenu) {
      clearHoverTimer();
      setHoveredPreview(null);
    }
  }, [clearHoverTimer, contextMenu, hoverPreviewEnabled]);

  const hasActiveFilters =
    fileTypeFilter !== 'all' || dateFilter !== 'any' || sizeFilter !== 'any';
  const isSearchActive = searchQuery.trim().length > 0 || hasActiveFilters;

  const searchResults = useMemo(() => {
    if (!isSearchActive) return null;
    if (indexerStatus === 'stopped') {
      return {
        hits: [] as SearchHit[],
        elapsedMs: 0,
        indexedCount: 0,
        contentIndexedCount: 0,
        candidatesChecked: 0,
      };
    }
    return searchIndex.search(searchQuery, {
      scopePathPrefix: searchScope === 'current' ? currentPath : '/',
      searchContent: indexContentEnabled,
      fileType: fileTypeFilter,
      dateModified: dateFilter,
      sizeRange: sizeFilter,
      includeHidden: showHidden,
      includeSystem: showSystem,
      // Only cap results when there is an actual text query. Browsing a
      // directory with "All Types" (+/- date/size filters) should list every
      // matching entry instead of silently truncating the directory listing.
      limit: searchQuery.trim().length > 0 ? 150 : Infinity,
    });
  }, [
    currentPath,
    dateFilter,
    fileTypeFilter,
    indexContentEnabled,
    indexerStatus,
    isSearchActive,
    searchIndex,
    searchQuery,
    searchScope,
    showHidden,
    showSystem,
    sizeFilter,
  ]);

  const nautilusScripts = useMemo(() => listNautilusScripts(vfs), [vfs]);

  const navigatePaneTo = useCallback(
    (dirId: string, pane: PaneSide = activePane) => {
      if (!vfs.nodes[dirId] || vfs.nodes[dirId].type !== 'dir') return;
      setSearchQuery('');
      setFileTypeFilter('all');
      setDateFilter('any');
      setSizeFilter('any');
      setRenamingId(null);
      setHoveredPreview(null);

      if (splitEnabled && pane === 'right') {
        setRightSelectedIds([]);
        setRightTab((tab) => {
          if (tab.history[tab.cursor] === dirId) return tab;
          const nextHist = [...tab.history.slice(0, tab.cursor + 1), dirId];
          return { ...tab, history: nextHist, cursor: nextHist.length - 1 };
        });
      } else {
        setLeftSelectedIds([]);
        setTableScrollTop(0);
        if (tableContainerRef.current) tableContainerRef.current.scrollTop = 0;
        setTabs((prev) =>
          prev.map((tab) => {
            if (tab.id !== activeTab.id) return tab;
            if (tab.history[tab.cursor] === dirId) return tab;
            const nextHist = [...tab.history.slice(0, tab.cursor + 1), dirId];
            return { ...tab, history: nextHist, cursor: nextHist.length - 1 };
          })
        );
      }

      const ancestors = getAncestors(vfs, dirId);
      setSidebarExpanded((prev) => {
        const next = { ...prev };
        for (const a of ancestors) next[a.id] = true;
        return next;
      });
    },
    [activePane, activeTab.id, splitEnabled, vfs]
  );

  useEffect(() => {
    if (!placeJumpTarget) return;
    navigatePaneTo(placeJumpTarget.id, activePane);
    onConsumePlaceJump?.();
  }, [activePane, navigatePaneTo, onConsumePlaceJump, placeJumpTarget]);

  const goBack = useCallback(
    (pane: PaneSide = activePane) => {
      if (splitEnabled && pane === 'right') {
        if (rightTab.cursor <= 0) return;
        setRightSelectedIds([]);
        setRightTab((t) => ({ ...t, cursor: t.cursor - 1 }));
      } else {
        if (activeTab.cursor <= 0) return;
        setLeftSelectedIds([]);
        setTabs((prev) =>
          prev.map((t) => (t.id === activeTab.id ? { ...t, cursor: t.cursor - 1 } : t))
        );
      }
      setSearchQuery('');
    },
    [activePane, activeTab, rightTab.cursor, splitEnabled]
  );

  const goForward = useCallback(
    (pane: PaneSide = activePane) => {
      if (splitEnabled && pane === 'right') {
        if (rightTab.cursor >= rightTab.history.length - 1) return;
        setRightSelectedIds([]);
        setRightTab((t) => ({ ...t, cursor: t.cursor + 1 }));
      } else {
        if (activeTab.cursor >= activeTab.history.length - 1) return;
        setLeftSelectedIds([]);
        setTabs((prev) =>
          prev.map((t) => (t.id === activeTab.id ? { ...t, cursor: t.cursor + 1 } : t))
        );
      }
      setSearchQuery('');
    },
    [activePane, activeTab, rightTab, splitEnabled]
  );

  const goUp = useCallback(
    (pane: PaneSide = activePane) => {
      const dId = splitEnabled && pane === 'right' ? rightDirId : leftDirId;
      const node = vfs.nodes[dId];
      if (node?.parentId) navigatePaneTo(node.parentId, pane);
    },
    [activePane, leftDirId, navigatePaneTo, rightDirId, splitEnabled, vfs.nodes]
  );

  const openInNewTab = useCallback((dirId: string) => {
    const newId = `tab-${Date.now()}`;
    setTabs((prev) => [...prev, { id: newId, history: [dirId], cursor: 0 }]);
    setActiveTabId(newId);
    setActivePane('left');
    setSearchQuery('');
  }, []);

  const closeTab = useCallback(
    (tabId: string) => {
      if (tabs.length <= 1) return;
      const idx = tabs.findIndex((t) => t.id === tabId);
      const remaining = tabs.filter((t) => t.id !== tabId);
      setTabs(remaining);
      if (activeTabId === tabId) {
        const fallback = remaining[Math.max(0, idx - 1)];
        setActiveTabId(fallback.id);
      }
    },
    [activeTabId, tabs]
  );

  const sortNodes = useCallback(
    (items: VFSNode[]) => {
      return [...items].sort((a, b) => {
        if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
        let cmp = 0;
        if (sortKey === 'name') cmp = a.name.localeCompare(b.name);
        else if (sortKey === 'size') cmp = a.size - b.size;
        else if (sortKey === 'permissions') cmp = a.permissions.localeCompare(b.permissions);
        else cmp = a.modifiedAt - b.modifiedAt;
        return sortAsc ? cmp : -cmp;
      });
    },
    [sortAsc, sortKey]
  );

  const buildFlattenedRows = useCallback(
    (rootDirId: string, expandedState: Record<string, boolean>): FlattenedRow[] => {
      const rows: FlattenedRow[] = [];
      const appendChildren = (parentId: string, depth: number) => {
        const cids = vfs.childrenMap[parentId] ?? [];
        const dotHidden = getDotHiddenNames(vfs, parentId);
        const childNodes = cids
          .map((cid) => vfs.nodes[cid])
          .filter((n): n is VFSNode => {
            if (!n) return false;
            if (!showHidden && isHiddenNode(vfs, n, dotHidden)) return false;
            if (!showSystem && isSystemNode(vfs, n)) return false;
            return true;
          });
        const sorted = sortNodes(childNodes);
        for (const node of sorted) {
          const subIds = vfs.childrenMap[node.id] ?? [];
          const hasChildDirs = node.type === 'dir' && subIds.length > 0;
          rows.push({
            node,
            depth,
            hasChildDirs,
            childCount: subIds.length,
          });
          if (node.type === 'dir' && expandedState[node.id] && depth < 6) {
            appendChildren(node.id, depth + 1);
          }
        }
      };
      appendChildren(rootDirId, 0);
      return rows;
    },
    [showHidden, showSystem, sortNodes, vfs]
  );

  const leftFlattenedRows = useMemo(
    () => buildFlattenedRows(leftDirId, tableExpanded),
    [buildFlattenedRows, leftDirId, tableExpanded]
  );
  const rightFlattenedRows = useMemo(
    () => (splitEnabled ? buildFlattenedRows(rightDirId, rightTableExpanded) : []),
    [buildFlattenedRows, rightDirId, rightTableExpanded, splitEnabled]
  );

  const flattenedRows = splitEnabled && activePane === 'right' ? rightFlattenedRows : leftFlattenedRows;

  const totalTableHeight = leftFlattenedRows.length * TABLE_ROW_HEIGHT;
  const tableStartIdx = Math.max(0, Math.floor(tableScrollTop / TABLE_ROW_HEIGHT) - TABLE_OVERSCAN);
  const tableEndIdx = Math.min(
    leftFlattenedRows.length,
    Math.ceil((tableScrollTop + tableViewportHeight) / TABLE_ROW_HEIGHT) + TABLE_OVERSCAN
  );
  const visibleLeftRows = leftFlattenedRows.slice(tableStartIdx, tableEndIdx);

  const directChildren = useMemo(() => {
    const cids = vfs.childrenMap[currentDir.id] ?? [];
    const dotHidden = getDotHiddenNames(vfs, currentDir.id);
    return sortNodes(
      cids
        .map((id) => vfs.nodes[id])
        .filter((n): n is VFSNode => {
          if (!n) return false;
          if (!showHidden && isHiddenNode(vfs, n, dotHidden)) return false;
          if (!showSystem && isSystemNode(vfs, n)) return false;
          return true;
        })
    );
  }, [currentDir.id, showHidden, showSystem, sortNodes, vfs]);

  const hiddenOrSystemFilteredCount = useMemo(() => {
    const cids = vfs.childrenMap[currentDir.id] ?? [];
    return Math.max(0, cids.length - directChildren.length);
  }, [currentDir.id, directChildren.length, vfs.childrenMap]);

  const startRename = useCallback((node: VFSNode) => {
    setRenamingId(node.id);
    setRenameDraft(node.name);
  }, []);

  const commitRename = useCallback(() => {
    if (!renamingId) return;
    if (renameDraft.trim()) {
      onUpdateVfs(renameEntry(vfs, renamingId, renameDraft));
    }
    setRenamingId(null);
  }, [onUpdateVfs, renameDraft, renamingId, vfs]);

  // Async chunked Copy/Move transfer worker with Conflict Dialog
  const startAsyncTransfer = useCallback(
    async (sourceIds: string[], targetDirId: string, mode: 'copy' | 'cut') => {
      if (sourceIds.length === 0) return;
      const latestStart = vfsRef.current;
      const destNode = latestStart.nodes[targetDirId];
      if (!destNode || destNode.type !== 'dir') return;

      const validIds = sourceIds.filter((id) => Boolean(latestStart.nodes[id]));
      if (validIds.length === 0) return;

      const destPath = getNodePath(latestStart, targetDirId);
      const totalBytes = validIds.reduce(
        (acc, id) => acc + Math.max(1024, latestStart.nodes[id]?.size ?? 1024),
        0
      );

      transferCancelRef.current = false;
      const jobId = `xfer_${Date.now()}`;
      setTransferJob({
        id: jobId,
        mode,
        currentItemName: latestStart.nodes[validIds[0]]?.name ?? '',
        completedItems: 0,
        totalItems: validIds.length,
        bytesDone: 0,
        totalBytes,
        destPath,
        status: 'running',
      });

      let workingVfs = latestStart;
      let bytesDone = 0;
      let completed = 0;
      let appliedCount = 0;
      let applyAllPolicy: ConflictPolicy | null = null;

      for (let idx = 0; idx < validIds.length; idx++) {
        if (transferCancelRef.current) {
          setTransferJob((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
          showToast('Transfer cancelled');
          return;
        }

        const srcId = validIds[idx];
        const srcNode = workingVfs.nodes[srcId];
        if (!srcNode) continue;

        setTransferJob((prev) =>
          prev
            ? {
                ...prev,
                status: 'running',
                currentItemName: srcNode.name,
                completedItems: completed,
                bytesDone,
              }
            : null
        );

        let chosenPolicy: ConflictPolicy = applyAllPolicy ?? 'keep-both';
        const conflict = findPasteConflict(workingVfs, srcId, targetDirId);

        if (conflict && !applyAllPolicy) {
          setTransferJob((prev) => (prev ? { ...prev, status: 'paused-conflict' } : null));
          const decision = await new Promise<{ policy: ConflictPolicy | 'cancel'; applyToAll: boolean }>(
            (resolve) => {
              setActiveConflict({
                sourceNode: srcNode,
                existingNode: conflict,
                destinationPath: destPath,
                remainingConflictsEstimate: validIds.length - idx - 1,
                resolve,
              });
            }
          );
          setActiveConflict(null);

          if (decision.policy === 'cancel') {
            transferCancelRef.current = true;
            setTransferJob((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
            showToast('Transfer cancelled');
            return;
          }
          chosenPolicy = decision.policy;
          if (decision.applyToAll) {
            applyAllPolicy = decision.policy;
          }
        }

        await new Promise((r) => window.setTimeout(r, 110));
        if (transferCancelRef.current) {
          setTransferJob((prev) => (prev ? { ...prev, status: 'cancelled' } : null));
          showToast('Transfer cancelled');
          return;
        }

        if (!(conflict && chosenPolicy === 'skip')) {
          workingVfs = applyPasteStep(workingVfs, srcId, targetDirId, mode, chosenPolicy);
          vfsRef.current = workingVfs;
          onUpdateVfs(workingVfs);
          appliedCount++;
        }

        completed++;
        bytesDone += Math.max(1024, srcNode.size);
        setTransferJob((prev) =>
          prev
            ? {
                ...prev,
                status: 'running',
                completedItems: completed,
                bytesDone,
              }
            : null
        );
      }

      if (mode === 'cut') {
        setClipboard(null);
        setLeftSelectedIds([]);
        setRightSelectedIds([]);
      }

      setTransferJob((prev) =>
        prev
          ? {
              ...prev,
              status: 'done',
              completedItems: appliedCount,
              bytesDone: totalBytes,
            }
          : null
      );
      showToast(`${mode === 'cut' ? 'Moved' : 'Copied'} ${appliedCount} item(s) to ${destPath}`);
      window.setTimeout(() => {
        setTransferJob((cur) => (cur?.id === jobId && cur.status === 'done' ? null : cur));
      }, 3200);
    },
    [onUpdateVfs, showToast]
  );

  const handlePaste = useCallback(
    (targetDirId?: string) => {
      if (!clipboard || clipboard.ids.length === 0) return;
      const destId = targetDirId ?? currentDir.id;
      void startAsyncTransfer(clipboard.ids, destId, clipboard.mode);
    },
    [clipboard, currentDir.id, startAsyncTransfer]
  );

  // Determine 2 files available to compare (either 2 selected in active pane, or 1 in left + 1 in right split pane)
  const compareCandidates = useMemo<[VFSNode, VFSNode] | null>(() => {
    const activeFiles = selectedIds
      .map((id) => vfs.nodes[id])
      .filter((n): n is VFSNode => Boolean(n && n.type === 'file'));
    if (activeFiles.length === 2) {
      return [activeFiles[0], activeFiles[1]];
    }
    if (splitEnabled) {
      const leftFiles = leftSelectedIds
        .map((id) => vfs.nodes[id])
        .filter((n): n is VFSNode => Boolean(n && n.type === 'file'));
      const rightFiles = rightSelectedIds
        .map((id) => vfs.nodes[id])
        .filter((n): n is VFSNode => Boolean(n && n.type === 'file'));
      if (leftFiles.length === 1 && rightFiles.length === 1 && leftFiles[0].id !== rightFiles[0].id) {
        return [leftFiles[0], rightFiles[0]];
      }
    }
    return null;
  }, [leftSelectedIds, rightSelectedIds, selectedIds, splitEnabled, vfs.nodes]);

  const openFileCompare = useCallback(() => {
    if (!compareCandidates) {
      showToast('Select 2 files (or 1 file in each split pane) to compare');
      return;
    }
    setComparePair(compareCandidates);
  }, [compareCandidates, showToast]);

  const toggleSplitView = useCallback(() => {
    setSplitEnabled((prev) => {
      const next = !prev;
      if (!next) setActivePane('left');
      showToast(next ? 'Dual-Pane Split View enabled (F3)' : 'Single-Pane View restored');
      return next;
    });
  }, [showToast]);

  const toggleHiddenFiles = useCallback(() => {
    setShowHidden((prev) => {
      const next = !prev;
      showToast(next ? 'Showing hidden files (.dotfiles, ~backups, .hidden)' : 'Hiding hidden files');
      return next;
    });
  }, [showToast]);

  const toggleSystemFiles = useCallback(() => {
    setShowSystem((prev) => {
      const next = !prev;
      showToast(next ? 'Showing OS system files (/etc, /usr, /var, /boot, /proc)' : 'Hiding OS system directories & root-owned entries');
      return next;
    });
  }, [showToast]);

  const handleCreateNewFolder = useCallback(() => {
    if (inTrash) return;
    const { nextState, createdId } = createEntry(vfs, currentDir.id, 'New Folder', 'dir');
    onUpdateVfs(nextState);
    setSelectedIds([createdId]);
    setRenamingId(createdId);
    setRenameDraft('New Folder');
  }, [currentDir.id, inTrash, onUpdateVfs, setSelectedIds, vfs]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        shortcutManagerOpen ||
        Boolean(kryptLockTab) ||
        bulkRenameOpen ||
        Boolean(comparePair) ||
        Boolean(activeConflict) ||
        Boolean(emailTargetIds) ||
        Boolean(propertiesNodeId)
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const inInput = Boolean(
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      );

      if (matchesShortcut(e, shortcuts.openKryptLock)) {
        if (!inInput || hasModifierOrFunctionKey(shortcuts.openKryptLock)) {
          e.preventDefault();
          const hasKlock = selectedIds.some((id) => vfs.nodes[id]?.name.endsWith('.klock'));
          setKryptLockTab(hasKlock ? 'decrypt' : 'encrypt');
          return;
        }
      }

      if (matchesShortcut(e, shortcuts.openShortcuts)) {
        if (!inInput || hasModifierOrFunctionKey(shortcuts.openShortcuts)) {
          e.preventDefault();
          setShortcutManagerOpen(true);
          return;
        }
      }

      if (matchesShortcut(e, shortcuts.focusSearch)) {
        if (!inInput || hasModifierOrFunctionKey(shortcuts.focusSearch)) {
          e.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
          return;
        }
      }

      if (matchesShortcut(e, shortcuts.editPath)) {
        if (!inInput || hasModifierOrFunctionKey(shortcuts.editPath)) {
          e.preventDefault();
          setPathDraft(currentPath);
          setEditingPath(activePane);
          window.setTimeout(() => pathInputRef.current?.select(), 20);
          return;
        }
      }

      if (matchesShortcut(e, shortcuts.toggleHidden)) {
        if (!inInput || hasModifierOrFunctionKey(shortcuts.toggleHidden)) {
          e.preventDefault();
          toggleHiddenFiles();
          return;
        }
      }

      if (matchesShortcut(e, shortcuts.toggleSystem)) {
        if (!inInput || hasModifierOrFunctionKey(shortcuts.toggleSystem)) {
          e.preventDefault();
          toggleSystemFiles();
          return;
        }
      }

      if (matchesShortcut(e, shortcuts.toggleSplit)) {
        if (!inInput || hasModifierOrFunctionKey(shortcuts.toggleSplit)) {
          e.preventDefault();
          toggleSplitView();
          return;
        }
      }

      if (matchesShortcut(e, shortcuts.toggleTerminal)) {
        if (!inInput || hasModifierOrFunctionKey(shortcuts.toggleTerminal)) {
          e.preventDefault();
          setTerminalCwdId(currentDir.id);
          setTerminalOpen((o) => !o);
          return;
        }
      }

      if (inInput) return;

      if (matchesShortcut(e, shortcuts.selectAll)) {
        e.preventDefault();
        setSelectedIds(flattenedRows.map((r) => r.node.id));
        return;
      }

      if (matchesShortcut(e, shortcuts.newFolder)) {
        e.preventDefault();
        handleCreateNewFolder();
        return;
      }

      if (matchesShortcut(e, shortcuts.copy) && selectedIds.length > 0) {
        e.preventDefault();
        setClipboard({ mode: 'copy', ids: selectedIds });
        showToast(`Copied ${selectedIds.length} item${selectedIds.length > 1 ? 's' : ''}`);
        return;
      }

      if (matchesShortcut(e, shortcuts.cut) && selectedIds.length > 0) {
        e.preventDefault();
        setClipboard({ mode: 'cut', ids: selectedIds });
        showToast(`Cut ${selectedIds.length} item${selectedIds.length > 1 ? 's' : ''}`);
        return;
      }

      if (matchesShortcut(e, shortcuts.paste) && clipboard) {
        e.preventDefault();
        handlePaste();
        return;
      }

      if (matchesShortcut(e, shortcuts.compareFiles) && compareCandidates) {
        e.preventDefault();
        openFileCompare();
        return;
      }

      if (matchesShortcut(e, shortcuts.bulkRename) && selectedIds.length >= 1 && !inTrash) {
        e.preventDefault();
        setBulkRenameOpen(true);
        return;
      }

      if (matchesShortcut(e, shortcuts.rename) && selectedIds.length === 1) {
        const node = vfs.nodes[selectedIds[0]];
        if (node) {
          e.preventDefault();
          startRename(node);
        }
        return;
      }

      if (matchesShortcut(e, shortcuts.delete) && selectedIds.length > 0 && !inTrash) {
        e.preventDefault();
        onUpdateVfs(moveToTrash(vfs, selectedIds));
        showToast(`Moved ${selectedIds.length} item${selectedIds.length > 1 ? 's' : ''} to Trash`);
        setSelectedIds([]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeConflict,
    activePane,
    bulkRenameOpen,
    clipboard,
    compareCandidates,
    comparePair,
    currentDir.id,
    currentPath,
    emailTargetIds,
    flattenedRows,
    handleCreateNewFolder,
    handlePaste,
    inTrash,
    kryptLockTab,
    onUpdateVfs,
    openFileCompare,
    propertiesNodeId,
    selectedIds,
    setSelectedIds,
    shortcutManagerOpen,
    shortcuts,
    showToast,
    startRename,
    toggleHiddenFiles,
    toggleSplitView,
    toggleSystemFiles,
    vfs,
  ]);

  const handleRowClickForPane = (
    e: React.MouseEvent,
    nodeId: string,
    pane: PaneSide,
    paneRows: FlattenedRow[]
  ) => {
    setActivePane(pane);
    const currentSel = pane === 'right' ? rightSelectedIds : leftSelectedIds;
    const setPaneSel = pane === 'right' ? setRightSelectedIds : setLeftSelectedIds;

    if (e.ctrlKey || e.metaKey) {
      setPaneSel((prev) =>
        prev.includes(nodeId) ? prev.filter((id) => id !== nodeId) : [...prev, nodeId]
      );
    } else if (e.shiftKey && currentSel.length > 0) {
      const visibleIds = paneRows.map((r) => r.node.id);
      const anchor = currentSel[currentSel.length - 1];
      const a = visibleIds.indexOf(anchor);
      const b = visibleIds.indexOf(nodeId);
      if (a !== -1 && b !== -1) {
        const [start, end] = a < b ? [a, b] : [b, a];
        setPaneSel(visibleIds.slice(start, end + 1));
      } else {
        setPaneSel([nodeId]);
      }
    } else {
      setPaneSel([nodeId]);
    }
  };

  const openNode = (node: VFSNode, pane: PaneSide = activePane) => {
    if (node.type === 'dir') {
      navigatePaneTo(node.id, pane);
    } else {
      setPropertiesNodeId(node.id);
    }
  };

  const openContextForNode = (e: React.MouseEvent, node: VFSNode | null, pane: PaneSide = activePane) => {
    e.preventDefault();
    e.stopPropagation();
    setHoveredPreview(null);
    setActivePane(pane);

    const paneSel = splitEnabled && pane === 'right' ? rightSelectedIds : leftSelectedIds;
    const setPaneSel = splitEnabled && pane === 'right' ? setRightSelectedIds : setLeftSelectedIds;
    const paneDirId = splitEnabled && pane === 'right' ? rightDirId : leftDirId;

    let effectiveSelected = paneSel;
    if (node && !paneSel.includes(node.id)) {
      effectiveSelected = [node.id];
      setPaneSel(effectiveSelected);
    }
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      targetNode: node,
      selectedCount: node ? effectiveSelected.length : 0,
      inTrash: paneDirId === vfs.trashId,
    });
  };

  const jumpToSearchHit = (hit: SearchHit) => {
    if (hit.type === 'dir') {
      navigatePaneTo(hit.id, activePane);
    } else if (hit.parentId) {
      navigatePaneTo(hit.parentId, activePane);
      setSelectedIds([hit.id]);
    }
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((p) => !p);
    else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const renderHighlighted = (text: string, query: string) => {
    const clean = query
      .trim()
      .split(/\s+/)
      .filter(
        (t) =>
          !t.startsWith('ext:') &&
          !t.startsWith('type:') &&
          !t.startsWith('modified:') &&
          !t.startsWith('date:') &&
          !t.startsWith('size:') &&
          !t.includes('*') &&
          !t.includes('?') &&
          !t.startsWith('>') &&
          !t.startsWith('<') &&
          t !== 'in:content'
      )
      .join(' ');
    if (!clean) return text;
    const idx = text.toLowerCase().indexOf(clean.toLowerCase());
    if (idx === -1) return text;
    return (
      <>
        {text.slice(0, idx)}
        <mark className="bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300 rounded-xs px-0.5 font-semibold">
          {text.slice(idx, idx + clean.length)}
        </mark>
        {text.slice(idx + clean.length)}
      </>
    );
  };

  const ancestors = getAncestors(vfs, currentDir.id);
  const propertiesNode = propertiesNodeId ? vfs.nodes[propertiesNodeId] ?? null : null;
  const emailNodes = useMemo(
    () => (emailTargetIds ? emailTargetIds.map((id) => vfs.nodes[id]).filter(Boolean) : []),
    [emailTargetIds, vfs.nodes]
  );

  const selectedNodesForBulkRename = useMemo(
    () => selectedIds.map((id) => vfs.nodes[id]).filter((n): n is VFSNode => Boolean(n)),
    [selectedIds, vfs.nodes]
  );

  const siblingNamesForBulkRename = useMemo(() => {
    const names = new Set<string>();
    for (const cid of vfs.childrenMap[currentDir.id] ?? []) {
      const n = vfs.nodes[cid];
      if (n) names.add(n.name);
    }
    return names;
  }, [currentDir.id, vfs.childrenMap, vfs.nodes]);

  const renderTreeRowsBlock = (
    rows: FlattenedRow[],
    pane: PaneSide,
    paneSelectedIds: string[],
    expandedState: Record<string, boolean>,
    setExpandedState: React.Dispatch<React.SetStateAction<Record<string, boolean>>>,
    virtualized?: {
      totalHeight: number;
      startIndex: number;
      visibleSlice: FlattenedRow[];
    }
  ) => {
    const slice = virtualized ? virtualized.visibleSlice : rows;
    const renderRowItem = (row: FlattenedRow, actualIndex: number, isAbsolute: boolean) => {
      const { node, depth, hasChildDirs, childCount } = row;
      const isSelected = paneSelectedIds.includes(node.id);
      const isExpanded = Boolean(expandedState[node.id]);
      const isRenaming = renamingId === node.id;
      const isCut = clipboard?.mode === 'cut' && clipboard.ids.includes(node.id);
      const isHiddenEntry = isHiddenNode(vfs, node);
      const isSystemEntry = isSystemNode(vfs, node);

      return (
        <div
          key={node.id}
          style={
            isAbsolute
              ? {
                  position: 'absolute',
                  top: actualIndex * TABLE_ROW_HEIGHT,
                  left: 0,
                  right: 0,
                  height: TABLE_ROW_HEIGHT,
                }
              : { height: TABLE_ROW_HEIGHT }
          }
          onClick={(e) => {
            e.stopPropagation();
            handleRowClickForPane(e, node.id, pane, rows);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setActivePane(pane);
            openNode(node, pane);
          }}
          onMouseEnter={(e) => handleItemHoverEnter(e, node)}
          onMouseMove={(e) => handleItemHoverMove(e, node)}
          onMouseLeave={handleItemHoverLeave}
          onContextMenu={(e) => openContextForNode(e, node, pane)}
          className={`grid grid-cols-[1fr_92px_118px_138px] items-center border-b border-slate-100 dark:border-slate-800/80 text-[13px] cursor-pointer transition-colors select-none ${
            isSelected
              ? 'bg-[#E95420]/10 dark:bg-[#E95420]/20'
              : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
          } ${isCut || isHiddenEntry ? 'opacity-70' : ''}`}
        >
          <div className="flex items-center gap-2 min-w-0 pr-3" style={{ paddingLeft: `${10 + depth * 20}px` }}>
            {node.type === 'dir' ? (
              <button
                type="button"
                aria-label={isExpanded ? `Collapse ${node.name}` : `Expand ${node.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setActivePane(pane);
                  setExpandedState((prev) => ({
                    ...prev,
                    [node.id]: !prev[node.id],
                  }));
                }}
                className={`w-5 h-5 flex items-center justify-center rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 shrink-0 ${
                  hasChildDirs ? 'text-slate-500 dark:text-slate-400' : 'text-slate-300 dark:text-slate-600'
                }`}
              >
                {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              </button>
            ) : (
              <span className="w-5 shrink-0" />
            )}

            <FileIcon
              type={node.type}
              ext={node.ext}
              name={node.name}
              expanded={isExpanded}
              className="w-4 h-4 shrink-0"
            />

            {isRenaming ? (
              <input
                type="text"
                autoFocus
                value={renameDraft}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRename();
                  else if (e.key === 'Escape') setRenamingId(null);
                }}
                className="px-1.5 py-0.5 text-xs bg-white dark:bg-slate-950 border border-[#E95420] rounded text-slate-900 dark:text-slate-100 focus:outline-none w-48"
              />
            ) : (
              <span className="font-medium text-slate-900 dark:text-slate-100 truncate">{node.name}</span>
            )}

            {isSystemEntry && (
              <span
                title="OS System directory / root-owned file"
                className="inline-flex items-center shrink-0"
              >
                <Shield
                  aria-label="System entry"
                  className="w-3 h-3 text-slate-400 dark:text-slate-500"
                />
              </span>
            )}

            {node.type === 'dir' && (
              <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                {childCount} items
              </span>
            )}
          </div>

          <div className="px-3 text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400">
            {node.type === 'dir' ? '—' : formatBytes(node.size)}
          </div>

          <div className="px-3 font-mono text-xs text-slate-500 dark:text-slate-400">
            {node.type === 'dir' ? 'd' : '-'}
            {node.permissions}
          </div>

          <div className="px-3 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
            {formatTimestamp(node.modifiedAt)}
          </div>
        </div>
      );
    };

    if (virtualized) {
      return (
        <div style={{ height: virtualized.totalHeight, position: 'relative' }}>
          {slice.map((row, idx) => renderRowItem(row, virtualized.startIndex + idx, true))}
        </div>
      );
    }

    return <div>{slice.map((row, idx) => renderRowItem(row, idx, false))}</div>;
  };

  const renderSplitPaneHeader = (pane: PaneSide, dirId: string, paneTab: TabEntry) => {
    const dir = vfs.nodes[dirId] ?? vfs.nodes[vfs.homeId];
    const path = getNodePath(vfs, dir.id);
    const isActive = activePane === pane;
    const paneSelCount = pane === 'right' ? rightSelectedIds.length : leftSelectedIds.length;
    return (
      <div
        className={`flex items-center justify-between gap-2 px-3 py-1.5 border-b text-xs ${
          isActive
            ? 'bg-[#E95420]/5 dark:bg-[#E95420]/10 border-[#E95420]/30'
            : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800'
        }`}
      >
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setActivePane(pane);
              goBack(pane);
            }}
            disabled={paneTab.cursor <= 0}
            aria-label={`${pane} pane back`}
            className="p-1 rounded text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setActivePane(pane);
              goUp(pane);
            }}
            disabled={!dir.parentId}
            aria-label={`${pane} pane up`}
            className="p-1 rounded text-slate-500 hover:bg-slate-200/70 dark:hover:bg-slate-800 disabled:opacity-30"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono text-[11.5px] font-medium text-slate-800 dark:text-slate-200 truncate">
            {path}
          </span>
        </div>
        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
          {pane === 'left' ? 'Left' : 'Right'}
          {paneSelCount > 0 ? ` · ${paneSelCount} sel` : ''}
        </span>
      </div>
    );
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col h-[calc(100vh-140px)] min-h-[640px]">
      {/* Multi-Tab Bar + Indexer Process Controls + Theme Switch */}
      <div className="flex flex-wrap items-center justify-between px-3 py-1.5 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 gap-2">
        <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
          {tabs.map((tab) => {
            const dirId = tab.history[tab.cursor];
            const dir = vfs.nodes[dirId];
            const isActive = tab.id === activeTab.id;
            return (
              <div
                key={tab.id}
                onClick={() => {
                  setActiveTabId(tab.id);
                  setActivePane('left');
                }}
                className={`group flex items-center gap-2 pl-3 pr-2 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                }`}
              >
                <FileIcon type="dir" name={dir?.name ?? ''} className="w-3.5 h-3.5" />
                <span className="max-w-[140px] truncate">{dir?.name === '/' ? 'Filesystem' : dir?.name ?? 'bernie'}</span>
                {tabs.length > 1 && (
                  <button
                    type="button"
                    aria-label="Close tab"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(tab.id);
                    }}
                    className="p-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => openInNewTab(vfs.homeId)}
            aria-label="New tab"
            className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* SQLite Indexer Pause / Stop Controls + Light/Dark Theme Switch */}
        <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 shrink-0">
          <div className="flex items-center gap-1.5 font-mono tabular-nums">
            <span>
              {indexerStatus === 'stopped'
                ? 'Indexer Stopped'
                : indexerStatus === 'paused'
                  ? `Indexer Paused${pendingIndexCount > 0 ? ` (${pendingIndexCount} queued)` : ''}`
                  : `${searchIndex.size.toLocaleString()} indexed`}
            </span>
            <button
              type="button"
              onClick={handlePauseIndexer}
              disabled={indexerStatus === 'stopped'}
              title={indexerStatus === 'paused' ? 'Resume SQLite trigram indexer' : 'Pause SQLite trigram indexer'}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-sans font-medium transition-colors disabled:opacity-40 ${
                indexerStatus === 'paused'
                  ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {indexerStatus === 'paused' ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
              <span>{indexerStatus === 'paused' ? 'Resume' : 'Pause'}</span>
            </button>
            <button
              type="button"
              onClick={handleStopIndexer}
              title={indexerStatus === 'stopped' ? 'Start SQLite trigram indexer' : 'Stop SQLite trigram indexer'}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-sans font-medium transition-colors ${
                indexerStatus === 'stopped'
                  ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {indexerStatus === 'stopped' ? <Play className="w-3 h-3" /> : <Square className="w-3 h-3" />}
              <span>{indexerStatus === 'stopped' ? 'Start' : 'Stop'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium transition-colors whitespace-nowrap"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-slate-600" />}
            <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
        </div>
      </div>

      {/* Navigation, Path Bar & Fast Search Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-1.5 flex-1 min-w-[220px]">
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => goBack()}
              disabled={currentTab.cursor <= 0}
              aria-label="Back"
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:text-slate-300 dark:disabled:text-slate-700 disabled:hover:bg-transparent transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => goForward()}
              disabled={currentTab.cursor >= currentTab.history.length - 1}
              aria-label="Forward"
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:text-slate-300 dark:disabled:text-slate-700 disabled:hover:bg-transparent transition-colors"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => goUp()}
              disabled={!currentDir.parentId}
              aria-label="Parent folder"
              className="p-1.5 rounded-md text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:text-slate-300 dark:disabled:text-slate-700 disabled:hover:bg-transparent transition-colors"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>

          {editingPath ? (
            <form
              className="flex-1 flex items-center"
              onSubmit={(e) => {
                e.preventDefault();
                const resolved = resolvePathToId(vfs, pathDraft, currentDir.id);
                if (resolved && vfs.nodes[resolved]?.type === 'dir') {
                  navigatePaneTo(resolved, editingPath);
                  setEditingPath(null);
                } else {
                  showToast(`Path not found: ${pathDraft}`);
                }
              }}
            >
              <input
                ref={pathInputRef}
                type="text"
                value={pathDraft}
                onChange={(e) => setPathDraft(e.target.value)}
                onBlur={() => setEditingPath(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setEditingPath(null);
                }}
                className="w-full px-2.5 py-1 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-[#E95420] rounded-md text-slate-900 dark:text-slate-100 focus:outline-none"
              />
            </form>
          ) : (
            <div className="flex-1 flex items-center justify-between bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1 min-w-0">
              <div className="flex items-center gap-1 overflow-x-auto text-xs min-w-0">
                {ancestors.map((anc, idx) => (
                  <Fragment key={anc.id}>
                    {idx > 0 && <span className="text-slate-400 dark:text-slate-600 select-none">/</span>}
                    <button
                      type="button"
                      onClick={() => navigatePaneTo(anc.id, activePane)}
                      className={`px-1.5 py-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 ${
                        idx === ancestors.length - 1
                          ? 'font-medium text-slate-900 dark:text-slate-100'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {anc.name === '/' ? 'root' : anc.name}
                    </button>
                  </Fragment>
                ))}
              </div>
              <button
                type="button"
                aria-label="Edit path"
                title="Edit path (Ctrl+L)"
                onClick={() => {
                  setPathDraft(currentPath);
                  setEditingPath(activePane);
                  window.setTimeout(() => pathInputRef.current?.select(), 20);
                }}
                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 shrink-0 ml-1"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Fast Search + Hidden + Split + Hover Preview + Actions */}
        <div className="flex flex-wrap items-center gap-1.5 w-full xl:w-auto">
          <div className="relative flex-1 min-w-[200px] xl:w-96">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setActiveSearchIdx(0);
              }}
              onKeyDown={(e) => {
                if (!searchResults || searchResults.hits.length === 0) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveSearchIdx((i) => Math.min(searchResults.hits.length - 1, i + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveSearchIdx((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  const chosen = searchResults.hits[activeSearchIdx];
                  if (chosen) jumpToSearchHit(chosen);
                } else if (e.key === 'Escape') {
                  setSearchQuery('');
                }
              }}
              placeholder="Search *.txt, krypt*, >1MB..."
              className="w-full pl-8 pr-20 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#E95420] focus:bg-white dark:focus:bg-slate-900"
            />
            <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchQuery('')}
                  className="p-0.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSearchScope((s) => (s === 'all' ? 'current' : 'all'))}
                className="px-1.5 py-0.5 text-[11px] font-medium rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-300/70 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
              >
                {searchScope === 'all' ? 'All /' : 'Folder'}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 ${
              showFilters || hasActiveFilters
                ? 'border-[#E95420] bg-[#E95420]/10 dark:bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Filters</span>
          </button>

          <button
            type="button"
            onClick={toggleSplitView}
            title={`Toggle Dual-Pane Split View (${formatShortcutLabel(shortcuts.toggleSplit)})`}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 ${
              splitEnabled
                ? 'border-[#E95420] bg-[#E95420]/10 dark:bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>Split ({formatShortcutLabel(shortcuts.toggleSplit)})</span>
          </button>

          {/* Show Hidden Files Checkbox */}
          <label
            title={`Show/hide .dotfiles, editor ~ backups, and .hidden entries (${formatShortcutLabel(shortcuts.toggleHidden)})`}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md cursor-pointer select-none whitespace-nowrap shrink-0 transition-colors ${
              showHidden
                ? 'border-[#E95420] bg-[#E95420]/10 dark:bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <input
              type="checkbox"
              checked={showHidden}
              onChange={toggleHiddenFiles}
              className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C] focus:ring-[#E95420]"
            />
            {showHidden ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 opacity-70" />}
            <span>Show Hidden ({formatShortcutLabel(shortcuts.toggleHidden)})</span>
          </label>

          {/* Show System Files Checkbox */}
          <label
            title={`Show/hide OS system directories and root-owned files (${formatShortcutLabel(shortcuts.toggleSystem)})`}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md cursor-pointer select-none whitespace-nowrap shrink-0 transition-colors ${
              showSystem
                ? 'border-[#E95420] bg-[#E95420]/10 dark:bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <input
              type="checkbox"
              checked={showSystem}
              onChange={toggleSystemFiles}
              className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C] focus:ring-[#E95420]"
            />
            <Shield className="w-3.5 h-3.5 opacity-80" />
            <span>System Files</span>
          </label>

          {/* Hover Mini Popup Preview Checkbox */}
          <label className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer select-none whitespace-nowrap shrink-0">
            <input
              type="checkbox"
              checked={hoverPreviewEnabled}
              onChange={(e) => setHoverPreviewEnabled(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C] focus:ring-[#E95420]"
            />
            <span>Hover Preview</span>
          </label>

          {!splitEnabled && (
            <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md border border-slate-200 dark:border-slate-700 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('tree')}
                title="Expandable Tree Table"
                className={`flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  viewMode === 'tree'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <ListTree className="w-3.5 h-3.5" />
                <span>Tree</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                title="Icon Grid"
                className={`flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  viewMode === 'grid'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span>Grid</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleCreateNewFolder}
            disabled={inTrash}
            title={`New Folder (${formatShortcutLabel(shortcuts.newFolder)})`}
            className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>New Folder</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const hasKlock = selectedIds.some((id) => vfs.nodes[id]?.name.endsWith('.klock'));
              setKryptLockTab(selectedIds.length > 0 ? (hasKlock ? 'decrypt' : 'encrypt') : 'bridge');
            }}
            title={`KryptLock Encryption & Ubuntu App Bridge (${formatShortcutLabel(shortcuts.openKryptLock)})`}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 ${
              kryptLockTab
                ? 'border-[#E95420] bg-[#E95420]/10 dark:bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <FileKey2 className="w-3.5 h-3.5 text-[#C2410C] dark:text-orange-400" />
            <span>KryptLock</span>
          </button>

          <button
            type="button"
            onClick={() => setShortcutManagerOpen(true)}
            title={`Customize Keyboard Shortcuts (${formatShortcutLabel(shortcuts.openShortcuts)})`}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 ${
              shortcutManagerOpen
                ? 'border-[#E95420] bg-[#E95420]/10 dark:bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>Shortcuts</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setTerminalCwdId(currentDir.id);
              setTerminalOpen((o) => !o);
            }}
            title={`Toggle Embedded Terminal (${formatShortcutLabel(shortcuts.toggleTerminal)})`}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 ${
              terminalOpen
                ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>Terminal</span>
          </button>
        </div>
      </div>

      {/* Collapsible Advanced Search Filters */}
      {(showFilters || hasActiveFilters) && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <span>Type</span>
              <select
                value={fileTypeFilter}
                onChange={(e) => setFileTypeFilter(e.target.value as FileCategoryFilter)}
                className="px-2 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:border-[#E95420]"
              >
                <option value="all">All Types</option>
                <option value="dir">Directories</option>
                <option value="code">Code &amp; Config</option>
                <option value="doc">Documents</option>
                <option value="archive">Archives &amp; .deb</option>
                <option value="script">Executable Scripts</option>
                <option value="encrypted">Encrypted (.klock)</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <span>Modified</span>
              <select
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value as DateModifiedFilter)}
                className="px-2 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:border-[#E95420]"
              >
                <option value="any">Any Date</option>
                <option value="today">Last 24 Hours</option>
                <option value="7d">Last 7 Days</option>
                <option value="30d">Last 30 Days</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <span>Size</span>
              <select
                value={sizeFilter}
                onChange={(e) => setSizeFilter(e.target.value as SizeRangeFilter)}
                className="px-2 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 text-xs focus:outline-none focus:border-[#E95420]"
              >
                <option value="any">Any Size</option>
                <option value="lt10kb">Under 10 KB</option>
                <option value="10kb_1mb">10 KB – 1 MB</option>
                <option value="gt1mb">Over 1 MB</option>
                <option value="gt100mb">Over 100 MB</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer select-none pl-1">
              <input
                type="checkbox"
                checked={indexContentEnabled}
                onChange={(e) => setIndexContentEnabled(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C] focus:ring-[#E95420]"
              />
              <span>Real-time Content Search ({searchIndex.contentIndexedSize} text files indexed)</span>
            </label>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-mono">Globs: *.txt · krypt*.sh · modified:7d · &gt;1mb</span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setFileTypeFilter('all');
                  setDateFilter('any');
                  setSizeFilter('any');
                }}
                className="text-[#C2410C] dark:text-orange-400 font-medium hover:underline"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      {/* Multi-Select Power Action Bar (Bulk Rename, Compare Files, Copy/Move Across Split Panes) */}
      {(selectedIds.length >= 1 || Boolean(compareCandidates)) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-slate-300">
            <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
              {selectedIds.length} selected {splitEnabled ? `(${activePane} pane)` : ''}
            </span>
            {selectedIds.length >= 1 && !inTrash && (
              <button
                type="button"
                onClick={() => setBulkRenameOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
              >
                <Replace className="w-3 h-3" />
                <span>Bulk Rename ({formatShortcutLabel(shortcuts.bulkRename)})</span>
              </button>
            )}
            {compareCandidates && (
              <button
                type="button"
                onClick={openFileCompare}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-[#C2410C] text-white font-medium hover:bg-[#9A3412]"
              >
                <FileDiff className="w-3 h-3" />
                <span>
                  Compare ({compareCandidates[0].name} vs {compareCandidates[1].name})
                </span>
              </button>
            )}
            {splitEnabled && selectedIds.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => void startAsyncTransfer(selectedIds, otherDirId, 'copy')}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>Copy to Other Pane</span>
                </button>
                <button
                  type="button"
                  onClick={() => void startAsyncTransfer(selectedIds, otherDirId, 'cut')}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  <span>Move to Other Pane</span>
                </button>
              </>
            )}
          </div>
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setLeftSelectedIds([]);
                setRightSelectedIds([]);
              }}
              className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white underline"
            >
              Clear selection
            </button>
          )}
        </div>
      )}

      {/* Pending Clipboard or Trash Banner */}
      {(clipboard || inTrash) && (
        <div className="flex items-center justify-between px-4 py-1.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-xs">
          {clipboard ? (
            <div className="flex items-center gap-3 text-slate-700 dark:text-slate-300">
              <span>
                {clipboard.mode === 'cut' ? 'Ready to move' : 'Copied to clipboard'}:{' '}
                <strong className="font-medium text-slate-900 dark:text-slate-100">{clipboard.ids.length} item(s)</strong>
              </span>
              {!inTrash && (
                <button
                  type="button"
                  onClick={() => handlePaste()}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-[#C2410C] text-white font-medium hover:bg-[#9A3412]"
                >
                  <Clipboard className="w-3 h-3" />
                  <span>Paste Here</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setClipboard(null)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white underline"
              >
                Clear
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-3 text-slate-700 dark:text-slate-300">
              <span>Trash · Right-click any item to restore it to its original directory</span>
            </div>
          )}
          {inTrash && directChildren.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onUpdateVfs(deletePermanently(vfs, directChildren.map((c) => c.id)));
                showToast('Emptied Trash');
              }}
              className="px-2.5 py-0.5 rounded border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 font-medium"
            >
              Empty Trash
            </button>
          )}
        </div>
      )}

      {/* Async Copy/Move Transfer Queue Progress Banner */}
      <TransferQueueBanner
        job={transferJob}
        onCancel={() => {
          transferCancelRef.current = true;
        }}
        onDismiss={() => setTransferJob(null)}
      />

      {/* Main Split Workspace */}
      <div className="flex flex-1 min-h-0">
        <aside className="w-64 border-r border-slate-200 dark:border-slate-800 bg-[#FAFAFB] dark:bg-slate-950/60 flex flex-col shrink-0 p-2.5 min-h-0">
          <div className="flex flex-col flex-1 min-h-0">
            <VirtualizedTree
              vfs={vfs}
              activeDirId={currentDir.id}
              showHidden={showHidden}
              showSystem={showSystem}
              expandedMap={sidebarExpanded}
              onToggleExpand={(dirId) =>
                setSidebarExpanded((prev) => ({ ...prev, [dirId]: !prev[dirId] }))
              }
              onExpandAll={(ids) =>
                setSidebarExpanded((prev) => {
                  const next = { ...prev };
                  for (const id of ids) next[id] = true;
                  return next;
                })
              }
              onCollapseAll={() => setSidebarExpanded({ root: true })}
              onSelectDir={(dirId) => navigatePaneTo(dirId, activePane)}
              onContextMenuDir={(e, node) => openContextForNode(e, node, activePane)}
            />
          </div>
        </aside>

        {/* Main File Table / Split Panes / Search Results Viewport */}
        <div
          className="flex-1 flex flex-col min-w-0 bg-white dark:bg-slate-900 relative"
          onMouseLeave={handleItemHoverLeave}
        >
          {searchResults ? (
            <div className="flex-1 flex flex-col min-h-0" onContextMenu={(e) => openContextForNode(e, null, activePane)}>
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-xs">
                {indexerStatus === 'stopped' ? (
                  <div className="flex items-center gap-3 text-amber-700 dark:text-amber-300">
                    <span>SQLite trigram indexer is stopped. Start the indexer to search across files.</span>
                    <button
                      type="button"
                      onClick={handleStopIndexer}
                      className="px-2.5 py-0.5 rounded bg-[#C2410C] text-white font-medium hover:bg-[#9A3412]"
                    >
                      Start Indexer
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-slate-300">
                    <span className="font-medium text-slate-900 dark:text-slate-100 tabular-nums">
                      {searchResults.hits.length} match{searchResults.hits.length === 1 ? '' : 'es'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-[#C2410C] dark:text-orange-400 font-medium">
                      {searchResults.elapsedMs.toFixed(2)} ms
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                      {searchResults.candidatesChecked.toLocaleString()} candidates checked across{' '}
                      {searchResults.indexedCount.toLocaleString()} entries (
                      {indexContentEnabled ? 'names + content' : 'names only'})
                    </span>
                  </div>
                )}
                <span className="text-slate-500 dark:text-slate-400">Double-click or Enter to open parent folder</span>
              </div>

              {searchResults.hits.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <Search className="w-8 h-8 text-slate-300 dark:text-slate-700 mb-3" />
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {indexerStatus === 'stopped' ? 'Indexer is stopped' : 'No files match your query'}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
                    {indexerStatus === 'stopped'
                      ? 'Click Start above to rebuild the trigram search index.'
                      : 'Try wildcard globs like *.txt, krypt*.sh, ext:py, or modified:7d.'}
                  </p>
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto velox-scroll">
                  <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <tr>
                        <th className="py-2 px-4">Name &amp; Match Context</th>
                        <th className="py-2 px-4">Path</th>
                        <th className="py-2 px-4 text-right w-24">Size</th>
                        <th className="py-2 px-4 text-right w-36">Modified</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-[13px]">
                      {searchResults.hits.map((hit, idx) => {
                        const node = vfs.nodes[hit.id];
                        const isHighlighted = idx === activeSearchIdx;
                        return (
                          <tr
                            key={hit.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveSearchIdx(idx);
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              jumpToSearchHit(hit);
                            }}
                            onMouseEnter={(e) => node && handleItemHoverEnter(e, node)}
                            onMouseMove={(e) => node && handleItemHoverMove(e, node)}
                            onMouseLeave={handleItemHoverLeave}
                            onContextMenu={(e) => node && openContextForNode(e, node, activePane)}
                            className={`cursor-pointer transition-colors ${
                              isHighlighted
                                ? 'bg-[#E95420]/10 dark:bg-[#E95420]/20'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            }`}
                          >
                            <td className="py-2 px-4">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <FileIcon type={hit.type} ext={hit.ext} name={hit.name} className="w-4 h-4 shrink-0" />
                                <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {renderHighlighted(hit.name, searchQuery)}
                                </span>
                                <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                                  {hit.matchSource === 'content'
                                    ? 'content match'
                                    : hit.matchSource === 'both'
                                      ? 'name + content'
                                      : ''}
                                </span>
                              </div>
                              {hit.contentSnippet && (
                                <div className="mt-1 pl-6.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-lg">
                                  {hit.contentSnippet}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-4 font-mono text-xs text-slate-500 dark:text-slate-400 truncate max-w-md">
                              {hit.path}
                            </td>
                            <td className="py-2 px-4 text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400">
                              {hit.type === 'dir' ? '—' : formatBytes(hit.size)}
                            </td>
                            <td className="py-2 px-4 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                              {formatTimestamp(hit.modifiedAt)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : splitEnabled ? (
            /* Dual-Pane Split View (F3) */
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 min-h-0 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800">
              {/* Left Pane */}
              <div
                onClick={() => {
                  setActivePane('left');
                  setLeftSelectedIds([]);
                }}
                onContextMenu={(e) => openContextForNode(e, null, 'left')}
                className={`flex flex-col min-h-0 ${
                  activePane === 'left' ? 'ring-1 ring-inset ring-[#E95420]/30' : ''
                }`}
              >
                {renderSplitPaneHeader('left', leftDirId, activeTab)}
                <div className="grid grid-cols-[1fr_92px_118px_138px] bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 select-none shrink-0">
                  <button type="button" onClick={() => toggleSort('name')} className="py-1.5 px-3 text-left">
                    Name {sortKey === 'name' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                  <button type="button" onClick={() => toggleSort('size')} className="py-1.5 px-3 text-right">
                    Size {sortKey === 'size' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                  <button type="button" onClick={() => toggleSort('permissions')} className="py-1.5 px-3 text-left">
                    Perms
                  </button>
                  <button type="button" onClick={() => toggleSort('modified')} className="py-1.5 px-3 text-right">
                    Modified
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto velox-scroll">
                  {leftFlattenedRows.length === 0 ? (
                    <div className="h-full flex items-center justify-center p-6 text-xs text-slate-400">
                      This folder is empty
                    </div>
                  ) : (
                    renderTreeRowsBlock(
                      leftFlattenedRows,
                      'left',
                      leftSelectedIds,
                      tableExpanded,
                      setTableExpanded
                    )
                  )}
                </div>
              </div>

              {/* Right Pane */}
              <div
                onClick={() => {
                  setActivePane('right');
                  setRightSelectedIds([]);
                }}
                onContextMenu={(e) => openContextForNode(e, null, 'right')}
                className={`flex flex-col min-h-0 ${
                  activePane === 'right' ? 'ring-1 ring-inset ring-[#E95420]/30' : ''
                }`}
              >
                {renderSplitPaneHeader('right', rightDirId, rightTab)}
                <div className="grid grid-cols-[1fr_92px_118px_138px] bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 select-none shrink-0">
                  <button type="button" onClick={() => toggleSort('name')} className="py-1.5 px-3 text-left">
                    Name {sortKey === 'name' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                  <button type="button" onClick={() => toggleSort('size')} className="py-1.5 px-3 text-right">
                    Size {sortKey === 'size' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                  <button type="button" onClick={() => toggleSort('permissions')} className="py-1.5 px-3 text-left">
                    Perms
                  </button>
                  <button type="button" onClick={() => toggleSort('modified')} className="py-1.5 px-3 text-right">
                    Modified
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto velox-scroll">
                  {rightFlattenedRows.length === 0 ? (
                    <div className="h-full flex items-center justify-center p-6 text-xs text-slate-400">
                      This folder is empty
                    </div>
                  ) : (
                    renderTreeRowsBlock(
                      rightFlattenedRows,
                      'right',
                      rightSelectedIds,
                      rightTableExpanded,
                      setRightTableExpanded
                    )
                  )}
                </div>
              </div>
            </div>
          ) : viewMode === 'tree' ? (
            <div
              className="flex-1 flex flex-col min-h-0"
              onClick={() => setLeftSelectedIds([])}
              onContextMenu={(e) => openContextForNode(e, null, 'left')}
            >
              <div className="grid grid-cols-[1fr_92px_118px_138px] bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400 select-none shrink-0">
                <button
                  type="button"
                  onClick={() => toggleSort('name')}
                  className="py-2 px-4 text-left hover:text-slate-900 dark:hover:text-slate-200"
                >
                  Name {sortKey === 'name' ? (sortAsc ? '↑' : '↓') : ''}
                </button>
                <button
                  type="button"
                  onClick={() => toggleSort('size')}
                  className="py-2 px-3 text-right hover:text-slate-900 dark:hover:text-slate-200"
                >
                  Size {sortKey === 'size' ? (sortAsc ? '↑' : '↓') : ''}
                </button>
                <button
                  type="button"
                  onClick={() => toggleSort('permissions')}
                  className="py-2 px-3 text-left hover:text-slate-900 dark:hover:text-slate-200"
                >
                  Permissions {sortKey === 'permissions' ? (sortAsc ? '↑' : '↓') : ''}
                </button>
                <button
                  type="button"
                  onClick={() => toggleSort('modified')}
                  className="py-2 px-3 text-right hover:text-slate-900 dark:hover:text-slate-200"
                >
                  Modified {sortKey === 'modified' ? (sortAsc ? '↑' : '↓') : ''}
                </button>
              </div>

              <div
                ref={tableContainerRef}
                onScroll={(e) => {
                  setTableScrollTop(e.currentTarget.scrollTop);
                  setHoveredPreview(null);
                }}
                className="flex-1 overflow-y-auto velox-scroll"
              >
                {leftFlattenedRows.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center p-8 text-center">
                    <FileIcon type="dir" name={currentDir.name} className="w-10 h-10 mb-3 opacity-60" />
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">This folder is empty</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Right-click anywhere to create a folder, document, run Scripts, or press Ctrl+H for dotfiles.
                    </p>
                  </div>
                ) : (
                  renderTreeRowsBlock(
                    leftFlattenedRows,
                    'left',
                    leftSelectedIds,
                    tableExpanded,
                    setTableExpanded,
                    {
                      totalHeight: totalTableHeight,
                      startIndex: tableStartIdx,
                      visibleSlice: visibleLeftRows,
                    }
                  )
                )}
              </div>
            </div>
          ) : (
            <div
              className="flex-1 overflow-y-auto velox-scroll p-4"
              onClick={() => setLeftSelectedIds([])}
              onContextMenu={(e) => openContextForNode(e, null, 'left')}
            >
              {directChildren.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center p-8 text-center">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">This folder is empty</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2.5">
                  {directChildren.map((node) => {
                    const isSelected = leftSelectedIds.includes(node.id);
                    const isRenaming = renamingId === node.id;
                    return (
                      <div
                        key={node.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRowClickForPane(e, node.id, 'left', leftFlattenedRows);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          openNode(node, 'left');
                        }}
                        onMouseEnter={(e) => handleItemHoverEnter(e, node)}
                        onMouseMove={(e) => handleItemHoverMove(e, node)}
                        onMouseLeave={handleItemHoverLeave}
                        onContextMenu={(e) => openContextForNode(e, node, 'left')}
                        className={`flex flex-col items-center text-center p-3 rounded-lg border cursor-pointer transition-colors select-none ${
                          isSelected
                            ? 'bg-[#E95420]/10 dark:bg-[#E95420]/20 border-[#E95420]/40'
                            : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/70 hover:border-slate-200 dark:hover:border-slate-700'
                        } ${isHiddenNode(vfs, node) ? 'opacity-70' : ''}`}
                      >
                        <FileIcon type={node.type} ext={node.ext} name={node.name} className="w-9 h-9 mb-2" />
                        {isRenaming ? (
                          <input
                            type="text"
                            autoFocus
                            value={renameDraft}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onBlur={commitRename}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename();
                              else if (e.key === 'Escape') setRenamingId(null);
                            }}
                            className="w-full px-1.5 py-0.5 text-xs text-center bg-white dark:bg-slate-950 border border-[#E95420] rounded text-slate-900 dark:text-slate-100"
                          />
                        ) : (
                          <span className="text-xs font-medium text-slate-900 dark:text-slate-100 line-clamp-2 break-all">
                            {node.name}
                          </span>
                        )}
                        <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 mt-1">
                          {node.type === 'dir'
                            ? `${(vfs.childrenMap[node.id] ?? []).length} items`
                            : formatBytes(node.size)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <TerminalDrawer
            open={terminalOpen}
            cwdId={terminalCwdId}
            vfs={vfs}
            onUpdateVfs={onUpdateVfs}
            onNavigateDir={(id) => {
              setTerminalCwdId(id);
              navigatePaneTo(id, activePane);
            }}
            onClose={() => setTerminalOpen(false)}
          />

          {toast && (
            <div className="pointer-events-none absolute bottom-4 right-4 z-40 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-xs font-medium px-3.5 py-2 rounded-lg shadow-lg">
              {toast}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Summary Bar */}
      <div className="flex items-center justify-between px-4 py-1.5 bg-slate-50 dark:bg-slate-950/70 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-slate-700 dark:text-slate-300 truncate">{currentPath}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums shrink-0">{directChildren.length} visible</span>
          {hiddenOrSystemFilteredCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => {
                  if (!showHidden) setShowHidden(true);
                  if (currentDir.id === vfs.rootId && !showSystem) setShowSystem(true);
                }}
                className="text-[#C2410C] dark:text-orange-400 hover:underline tabular-nums shrink-0"
              >
                {hiddenOrSystemFilteredCount} hidden/system filtered
              </button>
            </>
          )}
          {selectedIds.length > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-slate-900 dark:text-slate-100 font-medium tabular-nums shrink-0">
                {selectedIds.length} selected
              </span>
            </>
          )}
        </div>
        <div className="hidden md:flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
          <span>{formatShortcutLabel(shortcuts.newFolder)} New Folder</span>
          <span aria-hidden="true">·</span>
          <span>{formatShortcutLabel(shortcuts.rename)} Rename</span>
          <span aria-hidden="true">·</span>
          <span>{formatShortcutLabel(shortcuts.delete)} Delete</span>
          <span aria-hidden="true">·</span>
          <span>{formatShortcutLabel(shortcuts.toggleSplit)} Split View</span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={() => setShortcutManagerOpen(true)}
            className="text-[#C2410C] dark:text-orange-400 hover:underline font-medium"
          >
            {formatShortcutLabel(shortcuts.openShortcuts)} Customize Shortcuts
          </button>
        </div>
      </div>

      <ContextMenu
        menu={contextMenu}
        hasClipboard={Boolean(clipboard && clipboard.ids.length > 0)}
        splitEnabled={splitEnabled}
        canCompare={Boolean(compareCandidates)}
        showHidden={showHidden}
        showSystem={showSystem}
        shortcuts={shortcuts}
        scripts={nautilusScripts}
        onClose={() => setContextMenu(null)}
        onToggleHidden={toggleHiddenFiles}
        onToggleSystem={toggleSystemFiles}
        onOpenShortcuts={() => setShortcutManagerOpen(true)}
        onOpenKryptLock={(tab) => setKryptLockTab(tab)}
        onOpen={(node) => openNode(node, activePane)}
        onOpenNewTab={(node) => openInNewTab(node.id)}
        onCut={() => {
          if (selectedIds.length === 0) return;
          setClipboard({ mode: 'cut', ids: selectedIds });
          showToast(`Cut ${selectedIds.length} item(s)`);
        }}
        onCopy={() => {
          if (selectedIds.length === 0) return;
          setClipboard({ mode: 'copy', ids: selectedIds });
          showToast(`Copied ${selectedIds.length} item(s)`);
        }}
        onPaste={() => {
          const target = contextMenu?.targetNode?.type === 'dir' ? contextMenu.targetNode.id : currentDir.id;
          handlePaste(target);
        }}
        onDuplicate={() => {
          if (selectedIds.length === 0) return;
          const parentId = contextMenu?.targetNode?.parentId ?? currentDir.id;
          onUpdateVfs(pasteEntries(vfs, selectedIds, parentId, 'copy'));
          showToast(`Duplicated ${selectedIds.length} item(s)`);
        }}
        onRename={startRename}
        onBulkRename={() => setBulkRenameOpen(true)}
        onCompare={openFileCompare}
        onCopyToOtherPane={() => {
          if (selectedIds.length > 0) void startAsyncTransfer(selectedIds, otherDirId, 'copy');
        }}
        onMoveToOtherPane={() => {
          if (selectedIds.length > 0) void startAsyncTransfer(selectedIds, otherDirId, 'cut');
        }}
        onNewFolder={handleCreateNewFolder}
        onNewFile={() => {
          const { nextState, createdId } = createEntry(vfs, currentDir.id, 'notes.txt', 'file');
          onUpdateVfs(nextState);
          setSelectedIds([createdId]);
          setRenamingId(createdId);
          setRenameDraft('notes.txt');
        }}
        onRunScript={(scriptNode) => {
          const targets =
            selectedIds.length > 0
              ? selectedIds
              : contextMenu?.targetNode
                ? [contextMenu.targetNode.id]
                : [];
          const result = executeNautilusScript(vfs, scriptNode, targets, currentDir.id);
          onUpdateVfs(result.nextState);
          if (result.openTerminal) {
            const cwd =
              contextMenu?.targetNode?.type === 'dir' ? contextMenu.targetNode.id : currentDir.id;
            setTerminalCwdId(cwd);
            setTerminalOpen(true);
          }
          showToast(result.summary);
        }}
        onOpenScriptsFolder={() => navigatePaneTo(vfs.scriptsDirId, activePane)}
        onEmailTo={(node) => {
          const targets = selectedIds.length > 0 ? selectedIds : [node.id];
          setEmailTargetIds(targets);
        }}
        onCompress={(fmt) => {
          if (selectedIds.length === 0) return;
          const parentId = contextMenu?.targetNode?.parentId ?? currentDir.id;
          const { nextState, archiveId } = compressEntries(vfs, selectedIds, parentId, fmt);
          onUpdateVfs(nextState);
          setSelectedIds([archiveId]);
          showToast(`Created ${nextState.nodes[archiveId]?.name}`);
        }}
        onExtract={(node) => {
          const destId = node.parentId ?? currentDir.id;
          onUpdateVfs(extractArchive(vfs, node.id, destId));
          showToast(`Extracted ${node.name}`);
        }}
        onCopyPath={(node) => {
          const full = getNodePath(vfs, node ? node.id : currentDir.id);
          navigator.clipboard?.writeText(full).catch(() => undefined);
          showToast(`Copied path: ${full}`);
        }}
        onOpenTerminal={(node) => {
          const cwd = node ? (node.type === 'dir' ? node.id : node.parentId ?? currentDir.id) : currentDir.id;
          setTerminalCwdId(cwd);
          setTerminalOpen(true);
        }}
        onProperties={(node) => setPropertiesNodeId(node.id)}
        onTrash={() => {
          if (selectedIds.length === 0) return;
          onUpdateVfs(moveToTrash(vfs, selectedIds));
          showToast(`Moved ${selectedIds.length} item(s) to Trash`);
          setSelectedIds([]);
        }}
        onRestore={() => {
          if (selectedIds.length === 0) return;
          onUpdateVfs(restoreFromTrash(vfs, selectedIds));
          showToast(`Restored ${selectedIds.length} item(s)`);
          setSelectedIds([]);
        }}
        onDeletePermanent={() => {
          if (selectedIds.length === 0) return;
          onUpdateVfs(deletePermanently(vfs, selectedIds));
          showToast(`Deleted ${selectedIds.length} item(s) permanently`);
          setSelectedIds([]);
        }}
      />

      {propertiesNode && (
        <PropertiesModal
          node={propertiesNode}
          fullPath={getNodePath(vfs, propertiesNode.id)}
          childCount={propertiesNode.type === 'dir' ? (vfs.childrenMap[propertiesNode.id] ?? []).length : undefined}
          onClose={() => setPropertiesNodeId(null)}
          onUpdatePermissions={(id, nextPerms) => {
            onUpdateVfs(updatePermissions(vfs, id, nextPerms));
          }}
        />
      )}

      {emailTargetIds && emailNodes.length > 0 && (
        <EmailToModal
          nodes={emailNodes}
          paths={emailNodes.map((n) => getNodePath(vfs, n.id))}
          onClose={() => setEmailTargetIds(null)}
          onSent={(recipient, count) => {
            showToast(`Prepared email to ${recipient} with ${count} attachment(s)`);
          }}
        />
      )}

      {bulkRenameOpen && selectedNodesForBulkRename.length > 0 && (
        <BulkRenameModal
          nodes={selectedNodesForBulkRename}
          existingSiblingNames={siblingNamesForBulkRename}
          onClose={() => setBulkRenameOpen(false)}
          onApply={(renames) => {
            const { nextState, renamedCount } = bulkRenameEntries(vfs, renames);
            onUpdateVfs(nextState);
            showToast(`Bulk renamed ${renamedCount} item(s)`);
          }}
        />
      )}

      {comparePair && (
        <FileCompareModal
          leftNode={comparePair[0]}
          rightNode={comparePair[1]}
          leftPath={getNodePath(vfs, comparePair[0].id)}
          rightPath={getNodePath(vfs, comparePair[1].id)}
          onClose={() => setComparePair(null)}
        />
      )}

      {shortcutManagerOpen && (
        <ShortcutManagerModal
          shortcuts={shortcuts}
          onSave={(next) => {
            setShortcuts(next);
            saveShortcuts(next);
            showToast('Custom keyboard shortcuts saved');
          }}
          onClose={() => setShortcutManagerOpen(false)}
        />
      )}

      {kryptLockTab && (
        <KryptLockModal
          vfs={vfs}
          currentDirId={currentDir.id}
          selectedNodes={selectedNodesForBulkRename}
          initialTab={kryptLockTab}
          onUpdateVfs={onUpdateVfs}
          onToast={showToast}
          onClose={() => setKryptLockTab(null)}
        />
      )}

      {activeConflict && <ConflictModal conflict={activeConflict} />}

      {hoverPreviewEnabled && <HoverPreviewPopup hovered={hoveredPreview} vfs={vfs} />}
    </div>
  );
}
