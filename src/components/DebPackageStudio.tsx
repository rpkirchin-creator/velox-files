import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Download, FileCode2, FolderArchive, Moon, RefreshCw, Sun } from 'lucide-react';
import type { DebArchitecture, DebBuildConfig, DebInspectResponse } from '../types/deb.ts';
import { formatBytes } from '../vfs/vfsOps.ts';

interface DebPackageStudioProps {
  config: DebBuildConfig;
  onChangeConfig: (next: DebBuildConfig) => void;
  onDownloadDeb: () => void;
  downloading: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function DebPackageStudio({
  config,
  onChangeConfig,
  onDownloadDeb,
  downloading,
  theme,
  onToggleTheme,
}: DebPackageStudioProps) {
  const [inspectData, setInspectData] = useState<DebInspectResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string>('DEBIAN/control');
  const [outputTab, setOutputTab] = useState<'source' | 'info' | 'contents'>('source');
  const [copied, setCopied] = useState(false);

  const runInspect = useCallback(async (cfg: DebBuildConfig) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/deb/inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Build inspection failed (${res.status})`);
      }
      const data: DebInspectResponse = await res.json();
      setInspectData(data);
      setSelectedFilePath((prev) =>
        data.files.some((f) => f.path === prev) ? prev : data.files[0]?.path ?? 'DEBIAN/control'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect .deb archive');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      runInspect(config);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [config, runInspect]);

  const activeFile = inspectData?.files.find((f) => f.path === selectedFilePath) ?? inspectData?.files[0] ?? null;

  const copyActiveCode = () => {
    const text =
      outputTab === 'source'
        ? activeFile?.content ?? ''
        : outputTab === 'info'
          ? inspectData?.dpkgInfo ?? ''
          : inspectData?.dpkgContents ?? '';
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-6 items-start">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Debian Package Configuration</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Target: <span className="font-mono text-slate-700 dark:text-slate-300">node v20.20.2 · npm 10.8.2 · x86_64</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div className="space-y-3.5 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1" htmlFor="deb-pkg-name">
              Package Name
            </label>
            <input
              id="deb-pkg-name"
              type="text"
              value={config.packageName}
              onChange={(e) => onChangeConfig({ ...config, packageName: e.target.value })}
              className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1" htmlFor="deb-version">
                Version
              </label>
              <input
                id="deb-version"
                type="text"
                value={config.version}
                onChange={(e) => onChangeConfig({ ...config, version: e.target.value })}
                className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1" htmlFor="deb-arch">
                Architecture
              </label>
              <select
                id="deb-arch"
                value={config.architecture}
                onChange={(e) => onChangeConfig({ ...config, architecture: e.target.value as DebArchitecture })}
                className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
              >
                <option value="amd64">amd64 (x86_64)</option>
                <option value="all">all (Portable GTK4)</option>
                <option value="arm64">arm64 (aarch64)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1" htmlFor="deb-maintainer">
              Maintainer
            </label>
            <input
              id="deb-maintainer"
              type="text"
              value={config.maintainer}
              onChange={(e) => onChangeConfig({ ...config, maintainer: e.target.value })}
              className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1" htmlFor="deb-desc">
              Short Summary
            </label>
            <input
              id="deb-desc"
              type="text"
              value={config.description}
              onChange={(e) => onChangeConfig({ ...config, description: e.target.value })}
              className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1" htmlFor="deb-kryptlock">
              kryptLock Binary / Script Path
            </label>
            <input
              id="deb-kryptlock"
              type="text"
              value={config.kryptLockCommand}
              onChange={(e) => onChangeConfig({ ...config, kryptLockCommand: e.target.value })}
              placeholder="/usr/bin/kryptlock"
              className="w-full px-3 py-1.5 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#E95420]"
            />
          </div>
        </div>

        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Included Capabilities</div>
          {[
            {
              key: 'includeNautilusScripts' as const,
              label: 'Nautilus Scripts Submenu (kryptLock)',
              desc: 'Scans ~/.local/share/nautilus/Scripts & sets NAUTILUS_SCRIPT_* env',
            },
            {
              key: 'indexFileContent' as const,
              label: 'Real-Time Content Trigram Indexing',
              desc: 'Indexes text contents alongside names & paths in pausable FTS5',
            },
            {
              key: 'enableTrigramDaemon' as const,
              label: 'SQLite FTS5 Search Daemon',
              desc: 'Adds systemd user service with SIGUSR1/SIGUSR2 pause & resume',
            },
            {
              key: 'setDefaultFileManager' as const,
              label: 'Register inode/directory Handler',
              desc: 'Sets .desktop MIME support in update-mime-database hook',
            },
            {
              key: 'includeArchiveActions' as const,
              label: 'Context Menu Compress & Extract',
              desc: 'Bundles zip compression and extraction actions',
            },
            {
              key: 'includeTerminalAction' as const,
              label: 'Open in Terminal Context Action',
              desc: 'Launches x-terminal-emulator in selected directory',
            },
          ].map((opt) => (
            <label key={opt.key} className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={config[opt.key]}
                onChange={(e) => onChangeConfig({ ...config, [opt.key]: e.target.checked })}
                className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-[#C2410C] focus:ring-[#E95420]"
              />
              <span>
                <span className="block text-xs font-medium text-slate-900 dark:text-slate-100">{opt.label}</span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">{opt.desc}</span>
              </span>
            </label>
          ))}
        </div>

        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <button
            type="button"
            onClick={onDownloadDeb}
            disabled={downloading}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold bg-[#C2410C] text-white rounded-md hover:bg-[#9A3412] disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloading ? 'Building .deb...' : 'Download .deb'}</span>
          </button>
          <button
            type="button"
            onClick={() => runInspect(config)}
            disabled={loading}
            aria-label="Rebuild and inspect"
            className="p-2 border border-slate-200 dark:border-slate-700 rounded-md text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col min-h-[640px]">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <FolderArchive className="w-4 h-4 text-[#C2410C] dark:text-orange-400 shrink-0" />
              <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {inspectData?.filename ?? `${config.packageName}_${config.version}_${config.architecture}.deb`}
              </span>
            </div>
            {inspectData && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                <span>{formatBytes(inspectData.sizeBytes)}</span>
                <span aria-hidden="true">·</span>
                <span>{inspectData.files.length} packaged files</span>
                <span aria-hidden="true">·</span>
                <span className="truncate max-w-xs" title={inspectData.sha256}>
                  sha256:{inspectData.sha256.slice(0, 16)}…
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-md">
            {(
              [
                { id: 'source', label: 'Package Files' },
                { id: 'info', label: 'dpkg-deb --info' },
                { id: 'contents', label: 'dpkg-deb --contents' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setOutputTab(tab.id)}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  outputTab === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="px-5 py-3 bg-red-50 dark:bg-red-950/60 border-b border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}

        {outputTab === 'source' ? (
          <div className="grid grid-cols-1 md:grid-cols-[260px_1fr] flex-1 min-h-0">
            <div className="border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-800 bg-[#FAFAFB] dark:bg-slate-950/60 p-2.5 space-y-1 overflow-y-auto velox-scroll">
              <div className="px-2 pb-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">Archive Contents</div>
              {inspectData?.files.map((file) => {
                const active = file.path === activeFile?.path;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedFilePath(file.path)}
                    className={`w-full text-left px-2.5 py-2 rounded-md transition-colors ${
                      active
                        ? 'bg-[#E95420]/10 dark:bg-[#E95420]/20 text-[#9A3412] dark:text-orange-300'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                      <span className="font-mono text-xs font-medium truncate">{file.path}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 font-mono mt-0.5 pl-5 tabular-nums">
                      <span>{file.mode}</span>
                      <span>{formatBytes(file.sizeBytes)}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col min-w-0 min-h-0 bg-slate-950 text-slate-100">
              <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800 bg-slate-900">
                <div className="min-w-0">
                  <div className="font-mono text-xs text-slate-200 truncate">{activeFile?.path ?? 'Loading...'}</div>
                  {activeFile?.summary && (
                    <div className="text-[11px] text-slate-400 truncate">{activeFile.summary}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={copyActiveCode}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800 rounded-md transition-colors shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="flex-1 p-4 text-xs font-mono leading-relaxed overflow-auto velox-scroll max-h-[560px]">
                {activeFile?.content ?? 'Building package manifest...'}
              </pre>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col bg-slate-950 text-slate-100 min-h-0">
            <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800 bg-slate-900">
              <span className="font-mono text-xs text-slate-300">
                {outputTab === 'info' ? '$ dpkg-deb --info' : '$ dpkg-deb --contents'}{' '}
                {inspectData?.filename}
              </span>
              <button
                type="button"
                onClick={copyActiveCode}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white bg-slate-800 rounded-md transition-colors shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="flex-1 p-4 text-xs font-mono leading-relaxed overflow-auto velox-scroll">
              {outputTab === 'info'
                ? inspectData?.dpkgInfo ?? 'Running dpkg-deb --info...'
                : inspectData?.dpkgContents ?? 'Running dpkg-deb --contents...'}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}
