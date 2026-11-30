import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileKey2,
  FolderSync,
  Lock,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  computeRealSha256,
  decryptWithKryptLock,
  encryptWithKryptLock,
  generateKryptLockScriptFiles,
  loadKryptLockProfile,
  saveKryptLockProfile,
  type KryptLockProfile,
} from '../crypto/kryptLockCrypto.ts';
import type { VFSNode, VFSState } from '../types/vfs.ts';
import { createEntry, deletePermanently, formatBytes, getNodePath } from '../vfs/vfsOps.ts';

export type KryptLockModalTab = 'encrypt' | 'decrypt' | 'bridge';

interface KryptLockModalProps {
  vfs: VFSState;
  currentDirId: string;
  selectedNodes: VFSNode[];
  initialTab?: KryptLockModalTab;
  onUpdateVfs: (next: VFSState) => void;
  onToast: (msg: string) => void;
  onClose: () => void;
}

export function KryptLockModal({
  vfs,
  currentDirId,
  selectedNodes,
  initialTab = 'encrypt',
  onUpdateVfs,
  onToast,
  onClose,
}: KryptLockModalProps) {
  const [tab, setTab] = useState<KryptLockModalTab>(initialTab);
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [shredOriginal, setShredOriginal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [digests, setDigests] = useState<Record<string, string>>({});

  // Candidate files: selected files, or all direct files in the current directory
  const availableFiles = useMemo(() => {
    const selectedFiles = selectedNodes.filter((n) => n.type === 'file');
    if (selectedFiles.length > 0) return selectedFiles;
    const cids = vfs.childrenMap[currentDirId] ?? [];
    return cids
      .map((id) => vfs.nodes[id])
      .filter((n): n is VFSNode => Boolean(n && n.type === 'file' && !n.trashed));
  }, [currentDirId, selectedNodes, vfs.childrenMap, vfs.nodes]);

  const [checkedIds, setCheckedIds] = useState<string[]>(() => {
    const pre = selectedNodes.filter((n) => n.type === 'file').map((n) => n.id);
    if (pre.length > 0) return pre;
    return availableFiles.slice(0, 3).map((n) => n.id);
  });

  const targetFiles = useMemo(
    () => availableFiles.filter((f) => checkedIds.includes(f.id)),
    [availableFiles, checkedIds]
  );

  // Bridge configuration for user's local kryptLock CLI / app
  const [profile, setProfile] = useState<KryptLockProfile>(() => loadKryptLockProfile());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const generatedScripts = useMemo(() => generateKryptLockScriptFiles(profile), [profile]);

  const toggleChecked = (id: string) => {
    setCheckedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleRunEncrypt = async () => {
    setErrorMsg(null);
    const candidates = targetFiles.filter((f) => !f.name.endsWith('.klock'));
    if (candidates.length === 0) {
      setErrorMsg('Select at least one unencrypted file to encrypt.');
      return;
    }
    if (!passphrase) {
      setErrorMsg('Enter a passphrase for PBKDF2 + AES-256-GCM encryption.');
      return;
    }

    setBusy(true);
    try {
      let nextVfs = vfs;
      const toDelete: string[] = [];
      const newDigests: Record<string, string> = { ...digests };

      for (const file of candidates) {
        const plain = file.content ?? `${file.name} (${formatBytes(file.size)})`;
        const { payload, sha256 } = await encryptWithKryptLock(plain, passphrase, file.name);
        const parentId = file.parentId ?? currentDirId;
        nextVfs = createEntry(nextVfs, parentId, `${file.name}.klock`, 'file', payload).nextState;
        newDigests[file.id] = sha256;
        if (shredOriginal) {
          toDelete.push(file.id);
        }
      }

      if (toDelete.length > 0) {
        nextVfs = deletePermanently(nextVfs, toDelete);
      }

      setDigests(newDigests);
      onUpdateVfs(nextVfs);
      onToast(
        `Encrypted ${candidates.length} file(s) with AES-256-GCM${shredOriginal ? ' (originals shredded)' : ''}`
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Encryption failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRunDecrypt = async () => {
    setErrorMsg(null);
    const candidates = targetFiles.filter((f) => f.name.endsWith('.klock'));
    if (candidates.length === 0) {
      setErrorMsg('Select at least one .klock file to decrypt.');
      return;
    }

    const requiresPass = candidates.some((f) => (f.content ?? '').startsWith('KRYPTLOCKv3::'));
    if (requiresPass && !passphrase) {
      setErrorMsg('Enter the decryption passphrase used to lock these .klock files.');
      return;
    }

    setBusy(true);
    try {
      let nextVfs = vfs;
      for (const file of candidates) {
        const result = await decryptWithKryptLock(file.content ?? '', passphrase);
        const outName = result.originName || file.name.replace(/\.klock$/, '') || 'decrypted.txt';
        const parentId = file.parentId ?? currentDirId;
        nextVfs = createEntry(nextVfs, parentId, outName, 'file', result.plaintext).nextState;
      }
      onUpdateVfs(nextVfs);
      onToast(`Decrypted ${candidates.length} .klock file(s)`);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Decryption failed');
    } finally {
      setBusy(false);
    }
  };

  const handleComputeHashes = async () => {
    if (targetFiles.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const next: Record<string, string> = { ...digests };
      for (const f of targetFiles) {
        next[f.id] = await computeRealSha256(f.content ?? `${f.name}:${f.size}`);
      }
      setDigests(next);
      onToast(`Computed SHA-256 digests for ${targetFiles.length} file(s)`);
    } finally {
      setBusy(false);
    }
  };

  const handleSyncScriptsToVfs = () => {
    saveKryptLockProfile(profile);
    let nextVfs = vfs;
    const existingIds = [...(nextVfs.childrenMap[nextVfs.scriptsDirId] ?? [])];
    const nextNodes = { ...nextVfs.nodes };

    for (const spec of generatedScripts) {
      const existingId = existingIds.find((cid) => nextNodes[cid]?.name === spec.name);
      if (existingId && nextNodes[existingId]) {
        nextNodes[existingId] = {
          ...nextNodes[existingId],
          content: spec.content,
          size: spec.content.length,
          permissions: 'rwxr-xr-x',
          modifiedAt: Date.now(),
        };
      } else {
        nextVfs = { ...nextVfs, nodes: nextNodes };
        const res = createEntry(nextVfs, nextVfs.scriptsDirId, spec.name, 'file', spec.content);
        nextVfs = res.nextState;
        const created = nextVfs.nodes[res.createdId];
        if (created) {
          nextVfs.nodes[res.createdId] = { ...created, permissions: 'rwxr-xr-x' };
        }
        Object.assign(nextNodes, nextVfs.nodes);
      }
    }

    onUpdateVfs({ ...nextVfs, nodes: nextNodes });
    onToast('Saved kryptLock profile & synced executable scripts to ~/.local/share/nautilus/Scripts');
  };

  const buildUbuntuInstallerScript = () => {
    const lines = [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      'SCRIPTS_DIR="$HOME/.local/share/nautilus/Scripts"',
      'CONFIG_DIR="$HOME/.config/velox-files"',
      'mkdir -p "$SCRIPTS_DIR" "$CONFIG_DIR"',
      '',
      `cat <<'EOF_CFG' > "$CONFIG_DIR/kryptlock.json"`,
      JSON.stringify(profile, null, 2),
      'EOF_CFG',
      '',
    ];
    for (const s of generatedScripts) {
      lines.push(`cat <<'EOF_SCR' > "$SCRIPTS_DIR/${s.name}"`);
      lines.push(s.content.trimEnd());
      lines.push('EOF_SCR');
      lines.push(`chmod 0755 "$SCRIPTS_DIR/${s.name}"`);
      lines.push('');
    }
    lines.push('echo "Installed kryptLock scripts into $SCRIPTS_DIR and Velox config into $CONFIG_DIR/kryptlock.json"');
    return lines.join('\n');
  };

  const handleDownloadInstaller = () => {
    const content = buildUbuntuInstallerScript();
    const blob = new Blob([content], { type: 'text/x-shellscript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'install-kryptlock-scripts.sh';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onToast('Downloaded install-kryptlock-scripts.sh');
  };

  const ubuntuOneLiner = `mkdir -p ~/.local/share/nautilus/Scripts ~/.config/velox-files && chmod +x ~/.local/share/nautilus/Scripts/*`;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kryptlock-modal-title"
        className="w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileKey2 className="w-4 h-4 text-[#C2410C] dark:text-orange-400 shrink-0" />
            <h3 id="kryptlock-modal-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              KryptLock Vault &amp; App Bridge
            </h3>
            <span className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
              · {profile.binaryPath}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close KryptLock modal"
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 pt-3 pb-2 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'encrypt', label: 'Encrypt (.klock)', icon: <Lock className="w-3.5 h-3.5" /> },
              { id: 'decrypt', label: 'Decrypt (.klock)', icon: <Unlock className="w-3.5 h-3.5" /> },
              { id: 'bridge', label: 'Connect Your kryptLock App', icon: <FileCode2 className="w-3.5 h-3.5" /> },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setTab(item.id);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                tab === item.id
                  ? 'border-[#E95420] bg-[#E95420]/10 dark:bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto velox-scroll p-5 space-y-4 text-xs">
          {errorMsg && (
            <div className="px-3.5 py-2.5 rounded-md bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {tab !== 'bridge' ? (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Target Files ({targetFiles.length} selected in {getNodePath(vfs, currentDirId)})
                  </span>
                  <button
                    type="button"
                    onClick={handleComputeHashes}
                    disabled={busy || targetFiles.length === 0}
                    className="inline-flex items-center gap-1 text-[#C2410C] dark:text-orange-400 hover:underline disabled:opacity-40"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Verify SHA-256</span>
                  </button>
                </div>

                {availableFiles.length === 0 ? (
                  <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-500 dark:text-slate-400 text-center">
                    No files in this directory. Select files in the file browser or open another folder.
                  </div>
                ) : (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800 max-h-48 overflow-y-auto velox-scroll">
                    {availableFiles.map((file) => {
                      const checked = checkedIds.includes(file.id);
                      const isLocked = file.name.endsWith('.klock');
                      const hash = digests[file.id];
                      return (
                        <label
                          key={file.id}
                          className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleChecked(file.id)}
                              className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C]"
                            />
                            <span className="font-mono text-slate-900 dark:text-slate-100 truncate">
                              {file.name}
                            </span>
                            <span className="text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                              {isLocked ? '· .klock encrypted' : `· ${formatBytes(file.size)}`}
                            </span>
                          </span>
                          {hash && (
                            <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400 shrink-0 tabular-nums">
                              sha256:{hash.slice(0, 12)}…
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="space-y-3 pt-1">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {tab === 'encrypt'
                      ? 'Encryption Passphrase (AES-256-GCM · PBKDF2-SHA256 210k rounds)'
                      : 'Decryption Passphrase'}
                  </label>
                  <div className="relative">
                    <input
                      type={showPassphrase ? 'text' : 'password'}
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          if (tab === 'encrypt') void handleRunEncrypt();
                          else void handleRunDecrypt();
                        }
                      }}
                      placeholder={tab === 'encrypt' ? 'Enter strong vault passphrase...' : 'Enter passphrase for .klock file...'}
                      className="w-full pl-3 pr-10 py-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassphrase((v) => !v)}
                      aria-label={showPassphrase ? 'Hide passphrase' : 'Show passphrase'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      {showPassphrase ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {tab === 'encrypt' && (
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={shredOriginal}
                      onChange={(e) => setShredOriginal(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C]"
                    />
                    <Trash2 className="w-3.5 h-3.5 text-slate-500" />
                    <span>Securely shred source file after writing .klock archive</span>
                  </label>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-4">
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Velox Files connects directly to your Ubuntu <strong className="text-slate-900 dark:text-slate-100">kryptLock</strong> app in two ways:
                via <code className="font-mono text-slate-800 dark:text-slate-200">~/.local/share/nautilus/Scripts</code> (compatible with both Nautilus and Velox Files) and via the native GTK4 KryptLock menu configured by <code className="font-mono text-slate-800 dark:text-slate-200">~/.config/velox-files/kryptlock.json</code>.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Your kryptLock Executable / App Command
                  </label>
                  <input
                    type="text"
                    value={profile.binaryPath}
                    onChange={(e) => setProfile({ ...profile, binaryPath: e.target.value })}
                    placeholder="/usr/bin/kryptlock or ~/.local/bin/kryptlock"
                    className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Encrypt Command Template
                  </label>
                  <input
                    type="text"
                    value={profile.encryptTemplate}
                    onChange={(e) => setProfile({ ...profile, encryptTemplate: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Decrypt Command Template
                  </label>
                  <input
                    type="text"
                    value={profile.decryptTemplate}
                    onChange={(e) => setProfile({ ...profile, decryptTemplate: e.target.value })}
                    className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profile.useZenityPrompt}
                    onChange={(e) => setProfile({ ...profile, useZenityPrompt: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600 text-[#C2410C]"
                  />
                  <span>Prompt passphrase via Zenity GTK dialog in Nautilus Scripts</span>
                </label>

                <label className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <span>Shred passes</span>
                  <input
                    type="number"
                    min={1}
                    max={35}
                    value={profile.shredPasses}
                    onChange={(e) =>
                      setProfile({ ...profile, shredPasses: Math.max(1, Math.min(35, Number(e.target.value) || 3)) })
                    }
                    className="w-16 px-2 py-1 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded font-mono text-xs text-slate-900 dark:text-slate-100"
                  />
                </label>
              </div>

              {/* Generated Script Preview */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <span>Generated Script Preview (~/.local/share/nautilus/Scripts/kryptLock Encrypt (.klock))</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(ubuntuOneLiner).catch(() => undefined);
                      onToast('Copied Ubuntu Scripts setup command');
                    }}
                    className="inline-flex items-center gap-1 text-[#C2410C] dark:text-orange-400 hover:underline font-medium"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copy chmod Command</span>
                  </button>
                </div>
                <pre className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] leading-relaxed overflow-x-auto border border-slate-800 max-h-40">
                  {generatedScripts[0]?.content}
                </pre>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleSyncScriptsToVfs}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#C2410C] text-white font-medium hover:bg-[#9A3412] transition-colors"
                >
                  <FolderSync className="w-3.5 h-3.5" />
                  <span>Sync Scripts to Nautilus Folder</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadInstaller}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Ubuntu Installer (.sh)</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              {tab === 'bridge'
                ? 'Sync updates ~/.local/share/nautilus/Scripts immediately'
                : 'Real Web Crypto AES-256-GCM + PBKDF2-SHA256'}
            </span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Close
            </button>
            {tab === 'encrypt' && (
              <button
                type="button"
                disabled={busy || targetFiles.length === 0}
                onClick={() => void handleRunEncrypt()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-[#C2410C] text-white rounded-md hover:bg-[#9A3412] disabled:opacity-50 transition-colors"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>{busy ? 'Encrypting...' : 'Encrypt Selected (.klock)'}</span>
              </button>
            )}
            {tab === 'decrypt' && (
              <button
                type="button"
                disabled={busy || targetFiles.length === 0}
                onClick={() => void handleRunDecrypt()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-[#C2410C] text-white rounded-md hover:bg-[#9A3412] disabled:opacity-50 transition-colors"
              >
                <Unlock className="w-3.5 h-3.5" />
                <span>{busy ? 'Decrypting...' : 'Decrypt Selected'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
