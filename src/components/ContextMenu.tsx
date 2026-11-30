import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeftRight,
  Check,
  ChevronRight,
  Clipboard,
  Copy,
  Eye,
  FileCode2,
  FileDiff,
  FileKey2,
  FilePlus2,
  FolderCog,
  FolderOpen,
  FolderPlus,
  Info,
  Keyboard,
  Lock,
  Mail,
  PackageOpen,
  Pencil,
  Replace,
  RotateCcw,
  Scissors,
  Shield,
  Terminal,
  Trash2,
  Unlock,
} from 'lucide-react';
import { formatShortcutLabel, type ShortcutMap } from '../shortcuts/shortcutRegistry.ts';
import type { VFSNode } from '../types/vfs.ts';

export interface ContextMenuState {
  x: number;
  y: number;
  targetNode: VFSNode | null;
  selectedCount: number;
  inTrash: boolean;
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  hasClipboard: boolean;
  splitEnabled: boolean;
  canCompare: boolean;
  showHidden: boolean;
  showSystem: boolean;
  shortcuts: ShortcutMap;
  scripts: VFSNode[];
  onClose: () => void;
  onOpen: (node: VFSNode) => void;
  onOpenNewTab: (node: VFSNode) => void;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onDuplicate: () => void;
  onRename: (node: VFSNode) => void;
  onBulkRename: () => void;
  onCompare: () => void;
  onCopyToOtherPane: () => void;
  onMoveToOtherPane: () => void;
  onToggleHidden: () => void;
  onToggleSystem: () => void;
  onOpenShortcuts: () => void;
  onOpenKryptLock: (initialTab: 'encrypt' | 'decrypt' | 'bridge') => void;
  onNewFolder: () => void;
  onNewFile: () => void;
  onRunScript: (scriptNode: VFSNode) => void;
  onOpenScriptsFolder: () => void;
  onEmailTo: (node: VFSNode) => void;
  onCompress: (format: 'zip' | 'tar.gz') => void;
  onExtract: (node: VFSNode) => void;
  onCopyPath: (node: VFSNode | null) => void;
  onOpenTerminal: (node: VFSNode | null) => void;
  onProperties: (node: VFSNode) => void;
  onTrash: () => void;
  onRestore: () => void;
  onDeletePermanent: () => void;
}

export function ContextMenu({
  menu,
  hasClipboard,
  splitEnabled,
  canCompare,
  showHidden,
  showSystem,
  shortcuts,
  scripts,
  onClose,
  onOpen,
  onOpenNewTab,
  onCut,
  onCopy,
  onPaste,
  onDuplicate,
  onRename,
  onBulkRename,
  onCompare,
  onCopyToOtherPane,
  onMoveToOtherPane,
  onToggleHidden,
  onToggleSystem,
  onOpenShortcuts,
  onOpenKryptLock,
  onNewFolder,
  onNewFile,
  onRunScript,
  onOpenScriptsFolder,
  onEmailTo,
  onCompress,
  onExtract,
  onCopyPath,
  onOpenTerminal,
  onProperties,
  onTrash,
  onRestore,
  onDeletePermanent,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [scriptsOpen, setScriptsOpen] = useState(false);

  useEffect(() => {
    setScriptsOpen(false);
    if (!menu) return;
    const handlePointer = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', handlePointer);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handlePointer);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const menuWidth = 282;
  const menuHeight = menu.targetNode ? 595 : 430;
  const left = Math.min(menu.x, window.innerWidth - menuWidth - 12);
  const top = Math.min(menu.y, window.innerHeight - menuHeight - 12);
  const openSubmenuLeft = left + menuWidth + 240 > window.innerWidth;
  const node = menu.targetNode;
  const isArchive =
    node?.type === 'file' &&
    ['zip', 'gz', 'tgz', 'deb'].includes(node.ext.toLowerCase());

  const Item = ({
    icon,
    label,
    shortcut,
    danger,
    disabled,
    onClick,
  }: {
    icon: React.ReactNode;
    label: string;
    shortcut?: string;
    danger?: boolean;
    disabled?: boolean;
    onClick: () => void;
  }) => (
    <button
      type="button"
      disabled={disabled}
      onMouseEnter={() => setScriptsOpen(false)}
      onClick={() => {
        if (disabled) return;
        onClick();
        onClose();
      }}
      className={`w-full flex items-center justify-between gap-3 px-3 py-1.5 text-left text-[13px] rounded-md transition-colors ${
        disabled
          ? 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
          : danger
            ? 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50'
            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white'
      }`}
    >
      <span className="flex items-center gap-2.5 min-w-0">
        <span className="shrink-0 opacity-80">{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      {shortcut && (
        <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 shrink-0">{shortcut}</span>
      )}
    </button>
  );

  const Divider = () => <div className="my-1 border-t border-slate-100 dark:border-slate-800" />;

  const renderScriptsSubmenu = () => (
    <div className="relative" onMouseEnter={() => setScriptsOpen(true)}>
      <button
        type="button"
        onClick={() => setScriptsOpen((v) => !v)}
        className={`w-full flex items-center justify-between gap-3 px-3 py-1.5 text-left text-[13px] rounded-md transition-colors ${
          scriptsOpen
            ? 'bg-slate-100 dark:bg-slate-800 text-slate-950 dark:text-white'
            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-950 dark:hover:text-white'
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <FileCode2 className="w-4 h-4 shrink-0 text-[#C2410C] dark:text-orange-400" />
          <span className="truncate font-medium">Scripts</span>
        </span>
        <span className="flex items-center gap-1 text-[11px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
          <span>{scripts.length}</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </span>
      </button>

      {scriptsOpen && (
        <div
          style={{
            width: 248,
            [openSubmenuLeft ? 'right' : 'left']: 'calc(100% + 4px)',
            top: -4,
          }}
          className="absolute z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl p-1.5"
        >
          <div className="px-2.5 py-1 text-[10.5px] font-mono text-slate-400 dark:text-slate-500 truncate border-b border-slate-100 dark:border-slate-800 mb-1">
            ~/.local/share/nautilus/Scripts
          </div>
          {scripts.length === 0 ? (
            <div className="px-2.5 py-2 text-xs text-slate-500 dark:text-slate-400">
              No executable scripts found
            </div>
          ) : (
            scripts.map((script) => (
              <button
                key={script.id}
                type="button"
                onClick={() => {
                  onRunScript(script);
                  onClose();
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-left text-[12.5px] text-slate-700 dark:text-slate-200 hover:bg-[#E95420]/10 dark:hover:bg-[#E95420]/20 hover:text-[#9A3412] dark:hover:text-orange-300 rounded-md transition-colors"
              >
                <Terminal className="w-3.5 h-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
                <span className="truncate">{script.name}</span>
              </button>
            ))
          )}
          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
          <button
            type="button"
            onClick={() => {
              onOpenScriptsFolder();
              onClose();
            }}
            className="w-full flex items-center gap-2.5 px-2.5 py-1.5 text-left text-[12px] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white rounded-md transition-colors"
          >
            <FolderCog className="w-3.5 h-3.5 shrink-0" />
            <span>Open Scripts Folder</span>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: Math.max(8, left), top: Math.max(8, top), width: menuWidth }}
      className="fixed z-50 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xl p-1.5 select-none"
    >
      {node ? (
        <>
          <Item
            icon={<FolderOpen className="w-4 h-4" />}
            label={node.type === 'dir' ? 'Open Folder' : 'Preview File'}
            shortcut="Enter"
            onClick={() => onOpen(node)}
          />
          {node.type === 'dir' && (
            <Item
              icon={<FolderOpen className="w-4 h-4" />}
              label="Open in New Tab"
              onClick={() => onOpenNewTab(node)}
            />
          )}
          <Divider />
          {!menu.inTrash ? (
            <>
              <Item
                icon={<Scissors className="w-4 h-4" />}
                label={menu.selectedCount > 1 ? `Cut (${menu.selectedCount})` : 'Cut'}
                shortcut={shortcuts.cut ? formatShortcutLabel(shortcuts.cut) : undefined}
                onClick={onCut}
              />
              <Item
                icon={<Copy className="w-4 h-4" />}
                label={menu.selectedCount > 1 ? `Copy (${menu.selectedCount})` : 'Copy'}
                shortcut={shortcuts.copy ? formatShortcutLabel(shortcuts.copy) : undefined}
                onClick={onCopy}
              />
              {node.type === 'dir' && (
                <Item
                  icon={<Clipboard className="w-4 h-4" />}
                  label="Paste Into Folder"
                  shortcut={shortcuts.paste ? formatShortcutLabel(shortcuts.paste) : undefined}
                  disabled={!hasClipboard}
                  onClick={onPaste}
                />
              )}
              <Item
                icon={<Copy className="w-4 h-4" />}
                label="Duplicate"
                onClick={onDuplicate}
              />
              <Item
                icon={<Pencil className="w-4 h-4" />}
                label="Rename"
                shortcut={shortcuts.rename ? formatShortcutLabel(shortcuts.rename) : undefined}
                onClick={() => onRename(node)}
              />
              <Item
                icon={<Replace className="w-4 h-4" />}
                label={menu.selectedCount > 1 ? `Bulk Rename (${menu.selectedCount})...` : 'Bulk Rename...'}
                shortcut={shortcuts.bulkRename ? formatShortcutLabel(shortcuts.bulkRename) : undefined}
                onClick={onBulkRename}
              />
              {canCompare && (
                <Item
                  icon={<FileDiff className="w-4 h-4 text-[#C2410C] dark:text-orange-400" />}
                  label="Compare Files..."
                  shortcut={shortcuts.compareFiles ? formatShortcutLabel(shortcuts.compareFiles) : undefined}
                  onClick={onCompare}
                />
              )}
              {splitEnabled && (
                <>
                  <Item
                    icon={<ArrowLeftRight className="w-4 h-4" />}
                    label="Copy to Other Pane"
                    onClick={onCopyToOtherPane}
                  />
                  <Item
                    icon={<ArrowLeftRight className="w-4 h-4" />}
                    label="Move to Other Pane"
                    onClick={onMoveToOtherPane}
                  />
                </>
              )}
              <Divider />
              {node.name.endsWith('.klock') ? (
                <Item
                  icon={<Unlock className="w-4 h-4 text-[#C2410C] dark:text-orange-400" />}
                  label="Decrypt with KryptLock..."
                  shortcut={shortcuts.openKryptLock ? formatShortcutLabel(shortcuts.openKryptLock) : undefined}
                  onClick={() => onOpenKryptLock('decrypt')}
                />
              ) : (
                <Item
                  icon={<Lock className="w-4 h-4 text-[#C2410C] dark:text-orange-400" />}
                  label={menu.selectedCount > 1 ? `Encrypt (${menu.selectedCount}) with KryptLock...` : 'Encrypt with KryptLock...'}
                  shortcut={shortcuts.openKryptLock ? formatShortcutLabel(shortcuts.openKryptLock) : undefined}
                  onClick={() => onOpenKryptLock('encrypt')}
                />
              )}
              {renderScriptsSubmenu()}
              <Item
                icon={<Mail className="w-4 h-4" />}
                label={menu.selectedCount > 1 ? `Email To (${menu.selectedCount})...` : 'Email To...'}
                onClick={() => onEmailTo(node)}
              />
              <Divider />
              <Item
                icon={<Archive className="w-4 h-4" />}
                label="Compress to .zip"
                onClick={() => onCompress('zip')}
              />
              <Item
                icon={<Archive className="w-4 h-4" />}
                label="Compress to .tar.gz"
                onClick={() => onCompress('tar.gz')}
              />
              {isArchive && (
                <Item
                  icon={<PackageOpen className="w-4 h-4" />}
                  label="Extract Here"
                  onClick={() => onExtract(node)}
                />
              )}
              <Divider />
              <Item
                icon={<Terminal className="w-4 h-4" />}
                label="Open in Terminal Here"
                onClick={() => onOpenTerminal(node)}
              />
              <Item
                icon={<Copy className="w-4 h-4" />}
                label="Copy Full Path"
                onClick={() => onCopyPath(node)}
              />
              <Item
                icon={<Info className="w-4 h-4" />}
                label="Properties & Permissions"
                onClick={() => onProperties(node)}
              />
              <Divider />
              <Item
                icon={<Trash2 className="w-4 h-4" />}
                label="Move to Trash"
                shortcut={shortcuts.delete ? formatShortcutLabel(shortcuts.delete) : undefined}
                danger
                onClick={onTrash}
              />
            </>
          ) : (
            <>
              <Item
                icon={<RotateCcw className="w-4 h-4" />}
                label="Restore from Trash"
                onClick={onRestore}
              />
              <Item
                icon={<Info className="w-4 h-4" />}
                label="Properties"
                onClick={() => onProperties(node)}
              />
              <Divider />
              <Item
                icon={<Trash2 className="w-4 h-4" />}
                label="Delete Permanently"
                danger
                onClick={onDeletePermanent}
              />
            </>
          )}
        </>
      ) : (
        <>
          <Item
            icon={<FolderPlus className="w-4 h-4" />}
            label="New Folder"
            shortcut={shortcuts.newFolder ? formatShortcutLabel(shortcuts.newFolder) : undefined}
            onClick={onNewFolder}
          />
          <Item
            icon={<FilePlus2 className="w-4 h-4" />}
            label="New Document"
            onClick={onNewFile}
          />
          <Divider />
          {!menu.inTrash && (
            <>
              {renderScriptsSubmenu()}
              <Divider />
            </>
          )}
          <Item
            icon={<Clipboard className="w-4 h-4" />}
            label="Paste Here"
            shortcut={shortcuts.paste ? formatShortcutLabel(shortcuts.paste) : undefined}
            disabled={!hasClipboard || menu.inTrash}
            onClick={onPaste}
          />
          <Divider />
          <Item
            icon={showHidden ? <Check className="w-4 h-4 text-[#C2410C] dark:text-orange-400" /> : <Eye className="w-4 h-4" />}
            label="Show Hidden Files"
            shortcut={shortcuts.toggleHidden ? formatShortcutLabel(shortcuts.toggleHidden) : undefined}
            onClick={onToggleHidden}
          />
          <Item
            icon={showSystem ? <Check className="w-4 h-4 text-[#C2410C] dark:text-orange-400" /> : <Shield className="w-4 h-4" />}
            label="Show System Files"
            shortcut={shortcuts.toggleSystem ? formatShortcutLabel(shortcuts.toggleSystem) : undefined}
            onClick={onToggleSystem}
          />
          <Divider />
          <Item
            icon={<Terminal className="w-4 h-4" />}
            label="Open Terminal Here"
            shortcut={shortcuts.toggleTerminal ? formatShortcutLabel(shortcuts.toggleTerminal) : undefined}
            onClick={() => onOpenTerminal(null)}
          />
          <Item
            icon={<Copy className="w-4 h-4" />}
            label="Copy Directory Path"
            onClick={() => onCopyPath(null)}
          />
          <Item
            icon={<FileKey2 className="w-4 h-4 text-[#C2410C] dark:text-orange-400" />}
            label="KryptLock Vault & Bridge..."
            shortcut={shortcuts.openKryptLock ? formatShortcutLabel(shortcuts.openKryptLock) : undefined}
            onClick={() => onOpenKryptLock('bridge')}
          />
          <Item
            icon={<Keyboard className="w-4 h-4" />}
            label="Keyboard Shortcuts..."
            shortcut={shortcuts.openShortcuts ? formatShortcutLabel(shortcuts.openShortcuts) : undefined}
            onClick={onOpenShortcuts}
          />
        </>
      )}
    </div>
  );
}
