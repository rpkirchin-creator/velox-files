import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, Keyboard, RotateCcw, Search, X } from 'lucide-react';
import {
  SHORTCUT_DEFINITIONS,
  buildGtkShortcutsExport,
  eventToShortcutString,
  formatShortcutLabel,
  getDefaultShortcuts,
  normalizeBindingString,
  type ShortcutActionId,
  type ShortcutCategory,
  type ShortcutMap,
} from '../shortcuts/shortcutRegistry.ts';

interface ShortcutManagerModalProps {
  shortcuts: ShortcutMap;
  onSave: (next: ShortcutMap) => void;
  onClose: () => void;
}

interface PendingConflict {
  actionId: ShortcutActionId;
  binding: string;
  conflictingActionId: ShortcutActionId;
}

export function ShortcutManagerModal({ shortcuts, onSave, onClose }: ShortcutManagerModalProps) {
  const [draft, setDraft] = useState<ShortcutMap>(() => ({ ...shortcuts }));
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ShortcutCategory>('all');
  const [recordingId, setRecordingId] = useState<ShortcutActionId | null>(null);
  const [conflict, setConflict] = useState<PendingConflict | null>(null);

  const defaults = useMemo(() => getDefaultShortcuts(), []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (recordingId) {
        e.preventDefault();
        e.stopPropagation();

        if (e.key === 'Escape' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
          setRecordingId(null);
          return;
        }

        const captured = eventToShortcutString(e);
        if (!captured) return;

        const normalized = normalizeBindingString(captured);
        const existingOwner = SHORTCUT_DEFINITIONS.find(
          (def) => def.id !== recordingId && normalizeBindingString(draft[def.id]) === normalized
        );

        if (existingOwner) {
          setConflict({
            actionId: recordingId,
            binding: normalized,
            conflictingActionId: existingOwner.id,
          });
          setRecordingId(null);
          return;
        }

        setConflict(null);
        setDraft((prev) => ({ ...prev, [recordingId]: normalized }));
        setRecordingId(null);
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [draft, onClose, recordingId]);

  const filteredDefs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return SHORTCUT_DEFINITIONS.filter((def) => {
      if (categoryFilter !== 'all' && def.category !== categoryFilter) return false;
      if (!q) return true;
      const binding = (draft[def.id] || '').toLowerCase();
      return (
        def.label.toLowerCase().includes(q) ||
        def.description.toLowerCase().includes(q) ||
        def.category.toLowerCase().includes(q) ||
        binding.includes(q)
      );
    });
  }, [categoryFilter, draft, searchTerm]);

  const customizedCount = useMemo(
    () =>
      SHORTCUT_DEFINITIONS.filter(
        (def) => normalizeBindingString(draft[def.id]) !== normalizeBindingString(defaults[def.id])
      ).length,
    [defaults, draft]
  );

  const hasUnsavedChanges = useMemo(
    () =>
      SHORTCUT_DEFINITIONS.some(
        (def) => normalizeBindingString(draft[def.id]) !== normalizeBindingString(shortcuts[def.id])
      ),
    [draft, shortcuts]
  );

  const handleExportConfig = () => {
    const payload = {
      version: 1,
      gtkAccels: buildGtkShortcutsExport(draft),
      bindings: draft,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'shortcuts.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcut-manager-title"
        className="w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <Keyboard className="w-4 h-4 text-[#C2410C] dark:text-orange-400 shrink-0" />
            <h3 id="shortcut-manager-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Keyboard Shortcut Manager
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
              {customizedCount > 0 ? `· ${customizedCount} customized` : '· Default bindings'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcut manager"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter Bar */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
            {(['all', 'File Operations', 'View & Navigation', 'Tools'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  categoryFilter === cat
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {cat === 'all' ? 'All Actions' : cat}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter actions or keys..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-[#E95420]"
            />
          </div>
        </div>

        {/* Conflict Resolution Notice */}
        {conflict && (
          <div className="px-5 py-2.5 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-800/80 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>
                <strong className="font-mono">{formatShortcutLabel(conflict.binding)}</strong> is already assigned to{' '}
                <strong>
                  {SHORTCUT_DEFINITIONS.find((d) => d.id === conflict.conflictingActionId)?.label}
                </strong>
                .
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConflict(null)}
                className="px-2.5 py-1 rounded border border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/50 font-medium"
              >
                Keep Existing
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft((prev) => ({
                    ...prev,
                    [conflict.conflictingActionId]: '',
                    [conflict.actionId]: conflict.binding,
                  }));
                  setConflict(null);
                }}
                className="px-2.5 py-1 rounded bg-[#C2410C] text-white hover:bg-[#9A3412] font-medium"
              >
                Reassign &amp; Clear Conflict
              </button>
            </div>
          </div>
        )}

        {/* Shortcuts Table */}
        <div className="flex-1 overflow-y-auto velox-scroll min-h-[260px]">
          {filteredDefs.length === 0 ? (
            <div className="py-12 px-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No shortcuts match &ldquo;{searchTerm}&rdquo;.
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2 px-5">Action</th>
                  <th className="py-2 px-3 w-44">Hotkey Binding</th>
                  <th className="py-2 px-5 text-right w-40">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                {filteredDefs.map((def) => {
                  const currentBinding = draft[def.id];
                  const isRecording = recordingId === def.id;
                  const isModified =
                    normalizeBindingString(currentBinding) !== normalizeBindingString(def.defaultBinding);

                  return (
                    <tr
                      key={def.id}
                      className={`transition-colors ${
                        isRecording
                          ? 'bg-[#E95420]/10 dark:bg-[#E95420]/15'
                          : 'hover:bg-slate-50/90 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2.5 px-5 align-middle">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-900 dark:text-slate-100">{def.label}</span>
                          <span className="text-[11px] text-slate-400 dark:text-slate-500">· {def.category}</span>
                        </div>
                        <div className="text-[11.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {def.description}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 align-middle">
                        <button
                          type="button"
                          onClick={() => {
                            setConflict(null);
                            setRecordingId(isRecording ? null : def.id);
                          }}
                          className={`w-full px-2.5 py-1.5 rounded-md border font-mono text-xs text-left transition-colors whitespace-nowrap ${
                            isRecording
                              ? 'border-[#E95420] bg-white dark:bg-slate-950 text-[#C2410C] dark:text-orange-300 ring-2 ring-[#E95420]/30'
                              : currentBinding
                                ? 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200 hover:border-[#E95420]/60'
                                : 'border-dashed border-slate-300 dark:border-slate-700 text-slate-400 dark:text-slate-500 hover:border-slate-400'
                          }`}
                        >
                          {isRecording ? 'Press shortcut…' : formatShortcutLabel(currentBinding)}
                        </button>
                      </td>

                      <td className="py-2.5 px-5 align-middle text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setConflict(null);
                              setRecordingId(isRecording ? null : def.id);
                            }}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium whitespace-nowrap"
                          >
                            {isRecording ? 'Cancel' : 'Edit'}
                          </button>
                          {currentBinding && (
                            <button
                              type="button"
                              onClick={() => {
                                setConflict(null);
                                setDraft((prev) => ({ ...prev, [def.id]: '' }));
                              }}
                              title="Unbind shortcut"
                              className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
                            >
                              Clear
                            </button>
                          )}
                          {isModified && (
                            <button
                              type="button"
                              onClick={() => {
                                setConflict(null);
                                setDraft((prev) => ({ ...prev, [def.id]: def.defaultBinding }));
                              }}
                              title={`Reset to default (${def.defaultBinding})`}
                              className="p-1 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setConflict(null);
                setRecordingId(null);
                setDraft(getDefaultShortcuts());
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset All Defaults</span>
            </button>
            <button
              type="button"
              onClick={handleExportConfig}
              title="Download shortcuts.json for ~/.config/velox-files/shortcuts.json"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export shortcuts.json</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(draft);
                onClose();
              }}
              className="px-4 py-1.5 text-xs font-semibold bg-[#C2410C] text-white rounded-md hover:bg-[#9A3412] transition-colors whitespace-nowrap shrink-0"
            >
              {hasUnsavedChanges ? 'Save Shortcuts' : 'Done'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
