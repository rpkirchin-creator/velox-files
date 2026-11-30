import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, Pencil, X } from 'lucide-react';
import type { VFSNode } from '../types/vfs.ts';

type RenameMode = 'replace' | 'number' | 'affix' | 'case';
type CaseMode = 'lower' | 'upper' | 'title';

interface BulkRenameModalProps {
  nodes: VFSNode[];
  existingSiblingNames: Set<string>;
  onClose: () => void;
  onApply: (renames: Array<{ id: string; nextName: string }>) => void;
}

function splitName(name: string, isDir: boolean): { stem: string; ext: string } {
  if (isDir) return { stem: name, ext: '' };
  const idx = name.lastIndexOf('.');
  if (idx <= 0) return { stem: name, ext: '' };
  return { stem: name.slice(0, idx), ext: name.slice(idx) };
}

function toTitleCase(input: string): string {
  return input.replace(/\w\S*/g, (txt) => txt.charAt(0).toUpperCase() + txt.slice(1).toLowerCase());
}

export function BulkRenameModal({
  nodes,
  existingSiblingNames,
  onClose,
  onApply,
}: BulkRenameModalProps) {
  const [mode, setMode] = useState<RenameMode>('replace');
  const [findText, setFindText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);

  const [numberTemplate, setNumberTemplate] = useState('{name}_{n}');
  const [startNumber, setStartNumber] = useState(1);
  const [zeroPad, setZeroPad] = useState(3);

  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');

  const [caseMode, setCaseMode] = useState<CaseMode>('lower');
  const [applyToExt, setApplyToExt] = useState(false);

  const selectedOriginalSet = useMemo(() => new Set(nodes.map((n) => n.name)), [nodes]);

  const previewRows = useMemo(() => {
    let regexError: string | null = null;
    let compiled: RegExp | null = null;

    if (mode === 'replace' && findText) {
      try {
        const flags = caseSensitive ? 'g' : 'gi';
        const pattern = useRegex ? findText : findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        compiled = new RegExp(pattern, flags);
      } catch (err) {
        regexError = err instanceof Error ? err.message : 'Invalid regular expression';
      }
    }

    const mapped = nodes.map((node, index) => {
      const { stem, ext } = splitName(node.name, node.type === 'dir');
      let nextStem = stem;
      let nextExt = ext;

      if (mode === 'replace' && compiled) {
        if (applyToExt) {
          const joined = node.name.replace(compiled, replaceText);
          return { node, oldName: node.name, nextName: joined || node.name };
        }
        nextStem = stem.replace(compiled, replaceText);
      } else if (mode === 'number') {
        const numStr = String(startNumber + index).padStart(Math.max(1, zeroPad), '0');
        const rendered = (numberTemplate || '{name}_{n}')
          .replace(/\{name\}/g, stem)
          .replace(/\{n\}/g, numStr);
        nextStem = rendered || `${stem}_${numStr}`;
      } else if (mode === 'affix') {
        nextStem = `${prefix}${stem}${suffix}`;
      } else if (mode === 'case') {
        const tx = (val: string) =>
          caseMode === 'lower' ? val.toLowerCase() : caseMode === 'upper' ? val.toUpperCase() : toTitleCase(val);
        nextStem = tx(stem);
        if (applyToExt) nextExt = tx(ext);
      }

      const candidate = `${nextStem}${nextExt}`.trim() || node.name;
      return { node, oldName: node.name, nextName: candidate };
    });

    const seenTargets = new Map<string, number>();
    for (const r of mapped) {
      seenTargets.set(r.nextName, (seenTargets.get(r.nextName) ?? 0) + 1);
    }

    const enriched = mapped.map((r) => {
      const changed = r.nextName !== r.oldName;
      const duplicateInBatch = (seenTargets.get(r.nextName) ?? 0) > 1;
      const collidesExternal =
        changed && existingSiblingNames.has(r.nextName) && !selectedOriginalSet.has(r.nextName);
      return {
        ...r,
        changed,
        conflict: duplicateInBatch || collidesExternal,
      };
    });

    return { rows: enriched, regexError };
  }, [
    applyToExt,
    caseMode,
    caseSensitive,
    existingSiblingNames,
    findText,
    mode,
    nodes,
    numberTemplate,
    prefix,
    replaceText,
    selectedOriginalSet,
    startNumber,
    suffix,
    useRegex,
    zeroPad,
  ]);

  const changedCount = previewRows.rows.filter((r) => r.changed && !r.conflict).length;
  const hasConflict = previewRows.rows.some((r) => r.conflict);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
          <div className="flex items-center gap-2.5">
            <Pencil className="w-4 h-4 text-[#C2410C] dark:text-orange-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Bulk Rename ({nodes.length} selected item{nodes.length === 1 ? '' : 's'})
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bulk rename"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'replace', label: 'Find & Replace' },
              { id: 'number', label: 'Numbering' },
              { id: 'affix', label: 'Prefix / Suffix' },
              { id: 'case', label: 'Case Transform' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMode(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                mode === tab.id
                  ? 'border-[#E95420] bg-[#E95420]/10 dark:bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Controls */}
        <div className="px-5 py-3.5 bg-slate-50/70 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 space-y-3 text-xs">
          {mode === 'replace' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Find</label>
                <input
                  type="text"
                  value={findText}
                  onChange={(e) => setFindText(e.target.value)}
                  placeholder={useRegex ? 'e.g. ^v(\\d+)' : 'Text to replace'}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Replace With</label>
                <input
                  type="text"
                  value={replaceText}
                  onChange={(e) => setReplaceText(e.target.value)}
                  placeholder="Replacement text"
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
                />
              </div>
              <div className="sm:col-span-2 flex flex-wrap items-center gap-4 text-slate-600 dark:text-slate-400">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useRegex}
                    onChange={(e) => setUseRegex(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C]"
                  />
                  <span>Regular Expression</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={caseSensitive}
                    onChange={(e) => setCaseSensitive(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C]"
                  />
                  <span>Case Sensitive</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyToExt}
                    onChange={(e) => setApplyToExt(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C]"
                  />
                  <span>Include Extension</span>
                </label>
              </div>
              {previewRows.regexError && (
                <div className="sm:col-span-2 text-red-600 dark:text-red-400 font-mono">
                  Regex error: {previewRows.regexError}
                </div>
              )}
            </div>
          )}

          {mode === 'number' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Pattern</label>
                <input
                  type="text"
                  value={numberTemplate}
                  onChange={(e) => setNumberTemplate(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
                />
                <span className="text-[11px] text-slate-400 mt-1 block">Tokens: {'{name}'}, {'{n}'}</span>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Start Index</label>
                <input
                  type="number"
                  min={0}
                  value={startNumber}
                  onChange={(e) => setStartNumber(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Zero Padding</label>
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={zeroPad}
                  onChange={(e) => setZeroPad(Math.min(6, Math.max(1, Number(e.target.value) || 1)))}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
                />
              </div>
            </div>
          )}

          {mode === 'affix' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Prefix (before stem)</label>
                <input
                  type="text"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                  placeholder="e.g. 2026_"
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Suffix (before extension)</label>
                <input
                  type="text"
                  value={suffix}
                  onChange={(e) => setSuffix(e.target.value)}
                  placeholder="e.g. _backup"
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
                />
              </div>
            </div>
          )}

          {mode === 'case' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {(
                  [
                    { id: 'lower', label: 'lowercase' },
                    { id: 'upper', label: 'UPPERCASE' },
                    { id: 'title', label: 'Title Case' },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCaseMode(c.id)}
                    className={`px-2.5 py-1 rounded border font-mono text-xs ${
                      caseMode === c.id
                        ? 'border-[#E95420] bg-[#E95420]/10 dark:bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300 font-medium'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1.5 cursor-pointer text-slate-600 dark:text-slate-400">
                <input
                  type="checkbox"
                  checked={applyToExt}
                  onChange={(e) => setApplyToExt(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C]"
                />
                <span>Transform Extension</span>
              </label>
            </div>
          )}
        </div>

        {/* Live Preview Table */}
        <div className="flex-1 overflow-y-auto velox-scroll min-h-[180px]">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-2 px-4">Original Name</th>
                <th className="py-2 px-2 w-8" />
                <th className="py-2 px-4">New Name Preview</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
              {previewRows.rows.map((row) => (
                <tr key={row.node.id} className={row.conflict ? 'bg-red-50/70 dark:bg-red-950/30' : ''}>
                  <td className="py-2 px-4 text-slate-600 dark:text-slate-400 truncate max-w-[230px]">
                    {row.oldName}
                  </td>
                  <td className="py-2 px-2 text-slate-400">
                    <ArrowRight className="w-3.5 h-3.5" />
                  </td>
                  <td className="py-2 px-4 truncate max-w-[260px]">
                    {row.conflict ? (
                      <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400 font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{row.nextName} (collision)</span>
                      </span>
                    ) : row.changed ? (
                      <span className="text-[#C2410C] dark:text-orange-400 font-semibold">{row.nextName}</span>
                    ) : (
                      <span className="text-slate-400 dark:text-slate-500">{row.nextName}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {hasConflict
              ? 'Resolve name collisions before applying.'
              : `${changedCount} of ${nodes.length} item(s) will be renamed`}
          </span>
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
              disabled={changedCount === 0 || hasConflict || Boolean(previewRows.regexError)}
              onClick={() => {
                onApply(
                  previewRows.rows
                    .filter((r) => r.changed && !r.conflict)
                    .map((r) => ({ id: r.node.id, nextName: r.nextName }))
                );
                onClose();
              }}
              className="px-3.5 py-1.5 text-xs font-medium bg-[#C2410C] text-white rounded-md hover:bg-[#9A3412] disabled:opacity-50 transition-colors"
            >
              Apply Rename ({changedCount})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
