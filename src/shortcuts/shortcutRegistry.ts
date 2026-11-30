export type ShortcutActionId =
  | 'newFolder'
  | 'rename'
  | 'bulkRename'
  | 'delete'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'selectAll'
  | 'compareFiles'
  | 'toggleSplit'
  | 'toggleHidden'
  | 'toggleSystem'
  | 'focusSearch'
  | 'editPath'
  | 'toggleTerminal'
  | 'openShortcuts'
  | 'openKryptLock';

export type ShortcutCategory = 'File Operations' | 'View & Navigation' | 'Tools';

export interface ShortcutDefinition {
  id: ShortcutActionId;
  label: string;
  description: string;
  category: ShortcutCategory;
  defaultBinding: string;
  gtkActionName?: string;
}

export type ShortcutMap = Record<ShortcutActionId, string>;

export const SHORTCUT_STORAGE_KEY = 'velox-files-shortcuts-v1';

export const SHORTCUT_DEFINITIONS: ShortcutDefinition[] = [
  {
    id: 'newFolder',
    label: 'New Folder',
    description: 'Create a new directory in the active pane',
    category: 'File Operations',
    defaultBinding: 'Ctrl+Shift+N',
    gtkActionName: 'win.new-folder',
  },
  {
    id: 'rename',
    label: 'Rename',
    description: 'Inline rename the selected file or folder',
    category: 'File Operations',
    defaultBinding: 'F2',
    gtkActionName: 'win.rename',
  },
  {
    id: 'bulkRename',
    label: 'Bulk Rename',
    description: 'Batch rename selected items with regex, numbering, or affixes',
    category: 'File Operations',
    defaultBinding: 'Shift+F2',
    gtkActionName: 'win.bulk-rename',
  },
  {
    id: 'delete',
    label: 'Delete (Move to Trash)',
    description: 'Move selected entries to Trash',
    category: 'File Operations',
    defaultBinding: 'Delete',
    gtkActionName: 'win.trash',
  },
  {
    id: 'copy',
    label: 'Copy',
    description: 'Copy selected files or directories to clipboard',
    category: 'File Operations',
    defaultBinding: 'Ctrl+C',
    gtkActionName: 'win.copy',
  },
  {
    id: 'cut',
    label: 'Cut',
    description: 'Cut selected files or directories for moving',
    category: 'File Operations',
    defaultBinding: 'Ctrl+X',
    gtkActionName: 'win.cut',
  },
  {
    id: 'paste',
    label: 'Paste',
    description: 'Start async copy/move transfer into the active directory',
    category: 'File Operations',
    defaultBinding: 'Ctrl+V',
    gtkActionName: 'win.paste',
  },
  {
    id: 'selectAll',
    label: 'Select All',
    description: 'Select all visible entries in the active pane',
    category: 'File Operations',
    defaultBinding: 'Ctrl+A',
  },
  {
    id: 'compareFiles',
    label: 'Compare Selected Files',
    description: 'Open side-by-side & unified diff for 2 selected files',
    category: 'File Operations',
    defaultBinding: 'Ctrl+Shift+C',
    gtkActionName: 'win.compare-files',
  },
  {
    id: 'toggleSplit',
    label: 'Toggle Split View',
    description: 'Switch between single-pane and dual-pane split workspace',
    category: 'View & Navigation',
    defaultBinding: 'F3',
    gtkActionName: 'win.toggle-split',
  },
  {
    id: 'toggleHidden',
    label: 'Toggle Hidden Files',
    description: 'Show or hide .dotfiles, ~ backups, and .hidden entries',
    category: 'View & Navigation',
    defaultBinding: 'Ctrl+H',
    gtkActionName: 'win.toggle-hidden',
  },
  {
    id: 'toggleSystem',
    label: 'Toggle System Files',
    description: 'Show or hide /etc, /usr, /var, /proc and root-owned entries',
    category: 'View & Navigation',
    defaultBinding: 'Ctrl+Shift+H',
    gtkActionName: 'win.toggle-system',
  },
  {
    id: 'focusSearch',
    label: 'Focus Search',
    description: 'Jump cursor directly into the trigram & glob search box',
    category: 'View & Navigation',
    defaultBinding: 'Ctrl+F',
  },
  {
    id: 'editPath',
    label: 'Edit Location Path',
    description: 'Edit the directory path bar directly',
    category: 'View & Navigation',
    defaultBinding: 'Ctrl+L',
  },
  {
    id: 'toggleTerminal',
    label: 'Toggle Terminal',
    description: 'Open or close the embedded Ubuntu shell drawer',
    category: 'Tools',
    defaultBinding: 'Ctrl+`',
    gtkActionName: 'win.open-terminal',
  },
  {
    id: 'openShortcuts',
    label: 'Keyboard Shortcut Manager',
    description: 'Open custom hotkey preferences',
    category: 'Tools',
    defaultBinding: 'Ctrl+K',
    gtkActionName: 'win.edit-shortcuts',
  },
  {
    id: 'openKryptLock',
    label: 'KryptLock Vault & Scripts',
    description: 'Encrypt, decrypt, verify SHA-256, or link your kryptLock app',
    category: 'Tools',
    defaultBinding: 'Ctrl+Shift+K',
    gtkActionName: 'win.kryptlock-vault',
  },
];

export function getDefaultShortcuts(): ShortcutMap {
  const map = {} as ShortcutMap;
  for (const def of SHORTCUT_DEFINITIONS) {
    map[def.id] = def.defaultBinding;
  }
  return map;
}

export function loadShortcuts(): ShortcutMap {
  const defaults = getDefaultShortcuts();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(SHORTCUT_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<ShortcutActionId, unknown>>;
    const merged: ShortcutMap = { ...defaults };
    for (const def of SHORTCUT_DEFINITIONS) {
      const val = parsed[def.id];
      if (typeof val === 'string') {
        merged[def.id] = val;
      }
    }
    return merged;
  } catch {
    return defaults;
  }
}

export function saveShortcuts(map: ShortcutMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

const MODIFIER_ONLY_KEYS = new Set([
  'Control',
  'Shift',
  'Alt',
  'Meta',
  'CapsLock',
  'NumLock',
  'ScrollLock',
]);

function normalizeKeyToken(e: KeyboardEvent): string | null {
  if (MODIFIER_ONLY_KEYS.has(e.key)) return null;

  if (e.code === 'Backquote' || e.key === '`' || e.key === '~') return '`';
  if (e.code === 'Space' || e.key === ' ') return 'Space';
  if (e.key === 'Delete') return 'Delete';
  if (e.key === 'Backspace') return 'Backspace';
  if (e.key === 'Enter') return 'Enter';
  if (e.key === 'Tab') return 'Tab';
  if (e.key === 'Insert') return 'Insert';
  if (e.key === 'Home') return 'Home';
  if (e.key === 'End') return 'End';
  if (e.key === 'PageUp') return 'PageUp';
  if (e.key === 'PageDown') return 'PageDown';
  if (/^F([1-9]|1[0-2])$/i.test(e.key)) return e.key.toUpperCase();
  if (e.key.startsWith('Arrow')) return e.key;

  if (e.key.length === 1) {
    return e.key.toUpperCase();
  }
  return e.key;
}

export function eventToShortcutString(e: KeyboardEvent): string | null {
  const keyToken = normalizeKeyToken(e);
  if (!keyToken) return null;

  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(keyToken);
  return parts.join('+');
}

export function normalizeBindingString(binding: string): string {
  const tokens = binding
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return '';

  let hasCtrl = false;
  let hasAlt = false;
  let hasShift = false;
  let mainKey = '';

  for (const t of tokens) {
    const lower = t.toLowerCase();
    if (lower === 'ctrl' || lower === 'control' || lower === 'cmd' || lower === 'primary') {
      hasCtrl = true;
    } else if (lower === 'alt' || lower === 'option') {
      hasAlt = true;
    } else if (lower === 'shift') {
      hasShift = true;
    } else if (lower === 'del' || lower === 'delete') {
      mainKey = 'Delete';
    } else if (/^f([1-9]|1[0-2])$/i.test(t)) {
      mainKey = t.toUpperCase();
    } else if (t.length === 1) {
      mainKey = t.toUpperCase();
    } else {
      mainKey = t;
    }
  }

  if (!mainKey) return '';
  const ordered: string[] = [];
  if (hasCtrl) ordered.push('Ctrl');
  if (hasAlt) ordered.push('Alt');
  if (hasShift) ordered.push('Shift');
  ordered.push(mainKey);
  return ordered.join('+');
}

export function matchesShortcut(e: KeyboardEvent, binding: string): boolean {
  if (!binding) return false;
  const captured = eventToShortcutString(e);
  if (!captured) return false;
  return captured === normalizeBindingString(binding);
}

export function hasModifierOrFunctionKey(binding: string): boolean {
  if (!binding) return false;
  const norm = normalizeBindingString(binding);
  return norm.includes('Ctrl+') || norm.includes('Alt+') || /^((Shift|Alt|Ctrl)\+)*F([1-9]|1[0-2])$/.test(norm);
}

export function formatShortcutLabel(binding: string): string {
  if (!binding) return 'Unassigned';
  return normalizeBindingString(binding).replace(/\bDelete\b/, 'Del');
}

export function toGtkAccel(binding: string): string {
  if (!binding) return '';
  const norm = normalizeBindingString(binding);
  const tokens = norm.split('+');
  const main = tokens[tokens.length - 1] ?? '';
  const mods = tokens.slice(0, -1);

  let prefix = '';
  if (mods.includes('Ctrl')) prefix += '<Primary>';
  if (mods.includes('Alt')) prefix += '<Alt>';
  if (mods.includes('Shift')) prefix += '<Shift>';

  if (main === '`') return `${prefix}grave`;
  if (main === ' ') return `${prefix}space`;
  if (/^F([1-9]|1[0-2])$/.test(main)) return `${prefix}${main}`;
  if (main.length === 1) return `${prefix}${main.toLowerCase()}`;
  return `${prefix}${main}`;
}

export function buildGtkShortcutsExport(map: ShortcutMap): Record<string, string> {
  const out: Record<string, string> = {};
  for (const def of SHORTCUT_DEFINITIONS) {
    if (def.gtkActionName) {
      out[def.gtkActionName] = toGtkAccel(map[def.id]);
    }
  }
  return out;
}
