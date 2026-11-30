/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  FileCode2,
  FileKey2,
  Folder,
  HardDrive,
  Home,
  Shield,
  Trash2,
} from 'lucide-react';
import { DebPackageStudio } from './components/DebPackageStudio.tsx';
import { FileManagerWorkspace } from './components/FileManagerWorkspace.tsx';
import { InstallGuideView } from './components/InstallGuideView.tsx';
import { sanitizePackageName, sanitizeVersion } from './deb/debTemplates.ts';
import { DEFAULT_DEB_CONFIG, type DebBuildConfig } from './types/deb.ts';
import type { VFSState } from './types/vfs.ts';
import { createSeedVFS } from './vfs/seedFs.ts';

type WorkspaceSection = 'manager' | 'builder' | 'install';

export default function App() {
  const [section, setSection] = useState<WorkspaceSection>('manager');
  const [vfs, setVfs] = useState<VFSState>(() => createSeedVFS());
  const [debConfig, setDebConfig] = useState<DebBuildConfig>(DEFAULT_DEB_CONFIG);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [kryptLockOpenSignal, setKryptLockOpenSignal] = useState(false);
  const [placesOpen, setPlacesOpen] = useState(false);
  const [placeJumpTarget, setPlaceJumpTarget] = useState<{ id: string; nonce: number } | null>(null);
  const placesMenuRef = useRef<HTMLDivElement | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    const saved = window.localStorage.getItem('velox-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    window.localStorage.setItem('velox-theme', theme);
  }, [theme]);

  useEffect(() => {
    if (!placesOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (placesMenuRef.current && !placesMenuRef.current.contains(e.target as Node)) {
        setPlacesOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPlacesOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [placesOpen]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const handleDownloadDeb = useCallback(async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      const res = await fetch('/api/deb/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(debConfig),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `Package build failed (${res.status})`);
      }
      const blob = await res.blob();
      const pkg = sanitizePackageName(debConfig.packageName);
      const ver = sanitizeVersion(debConfig.version);
      const filename = `${pkg}_${ver}_${debConfig.architecture}.deb`;

      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Unable to download .deb package');
    } finally {
      setDownloading(false);
    }
  }, [debConfig]);

  const headerPlaces = [
    { id: vfs.homeId, label: 'bernie (Home)', path: '/home/bernie', icon: <Home className="w-4 h-4 text-slate-600 dark:text-slate-400" /> },
    { id: 'dir-desktop', label: 'Desktop', path: '/home/bernie/Desktop', icon: <Folder className="w-4 h-4 text-[#E95420]" /> },
    { id: 'dir-documents', label: 'Documents', path: '/home/bernie/Documents', icon: <Folder className="w-4 h-4 text-[#E95420]" /> },
    { id: 'dir-projects', label: 'Projects', path: '/home/bernie/Projects', icon: <Folder className="w-4 h-4 text-[#E95420]" /> },
    { id: 'dir-downloads', label: 'Downloads', path: '/home/bernie/Downloads', icon: <Folder className="w-4 h-4 text-[#E95420]" /> },
    {
      id: vfs.scriptsDirId,
      label: 'Nautilus Scripts',
      path: '~/.local/share/nautilus/Scripts',
      icon: <FileCode2 className="w-4 h-4 text-[#C2410C] dark:text-orange-400" />,
    },
    { id: 'mnt-nvme', label: 'NVMe Work', path: '/mnt/nvme-work', icon: <HardDrive className="w-4 h-4 text-slate-600 dark:text-slate-400" /> },
    { id: vfs.rootId, label: 'Filesystem (/)', path: '/', icon: <Shield className="w-4 h-4 text-slate-500 dark:text-slate-400" /> },
    { id: vfs.trashId, label: 'Trash', path: 'Trash', icon: <Trash2 className="w-4 h-4 text-slate-500 dark:text-slate-400" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F7F9] dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Three-Zone Top Bar Contract */}
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-6 py-2.5 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 shrink-0">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setSection('manager');
            }}
            className="flex items-center gap-2 shrink-0"
          >
            <img
              src="/krypt.png"
              alt="Velox-fileManager/kryptLock"
              className="w-10 h-10 object-contain shrink-0"
            />
            <span className="text-lg font-bold tracking-tight text-slate-950 dark:text-white whitespace-nowrap shrink-0">
              Velox-fileManager/kryptLock
            </span>
          </a>

          </div>

          {/* Enlarged KryptLock Icon Button */}
          <button
            type="button"
            onClick={() => {
              setSection('manager');
              setKryptLockOpenSignal(true);
            }}
            title="Open KryptLock Vault & App Bridge (Ctrl+Shift+K)"
            aria-label="Open KryptLock Vault & App Bridge"
            className="inline-flex items-center justify-center p-1.5 rounded-lg border border-[#C2410C]/30 bg-[#C2410C]/10 dark:bg-orange-500/15 text-[#C2410C] dark:text-orange-400 hover:bg-[#C2410C]/20 dark:hover:bg-orange-500/25 transition-colors shrink-0"
          >
            <FileKey2 className="w-7 h-7" />
          </button>

          {/* Places Dropdown positioned closer to center/search area */}
          <div ref={placesMenuRef} className="relative shrink-0 ml-4">
            <button
              type="button"
              onClick={() => setPlacesOpen((v) => !v)}
              aria-expanded={placesOpen}
              aria-haspopup="menu"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
            >
              <Folder className="w-3.5 h-3.5 text-[#E95420]" />
              <span>Places</span>
              <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${placesOpen ? 'rotate-180' : ''}`} />
            </button>

            {placesOpen && (
              <div
                role="menu"
                className="absolute left-0 mt-1.5 w-60 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg py-1.5 z-50"
              >
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Quick Places
                </div>
                {headerPlaces.map((p) => {
                  const count = (vfs.childrenMap[p.id] ?? []).length;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setSection('manager');
                        setPlaceJumpTarget({ id: p.id, nonce: Date.now() });
                        setPlacesOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-3 py-1.5 text-left text-xs text-slate-700 dark:text-slate-200 hover:bg-[#E95420]/10 dark:hover:bg-[#E95420]/20 hover:text-[#9A3412] dark:hover:text-orange-300 transition-colors"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        {p.icon}
                        <span className="truncate font-medium">{p.label}</span>
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 ml-2">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

        </div>

        <nav className="flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
          {(
            [
              { id: 'manager', label: 'File Manager' },
              { id: 'builder', label: 'Package Builder' },
              { id: 'install', label: 'Install Guide' },
            ] as const
          ).map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#E95420] text-slate-950 dark:text-white'
                    : 'border-transparent hover:text-slate-950 dark:hover:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={handleDownloadDeb}
            disabled={downloading}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-[#C2410C] text-white rounded-md hover:bg-[#9A3412] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloading ? 'Building .deb...' : 'Download .deb'}</span>
          </button>
        </div>
      </header>

      {downloadError && (
        <div className="mx-6 mt-4 px-4 py-2.5 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-900 rounded-lg flex items-center justify-between text-xs text-red-700 dark:text-red-300">
          <span>{downloadError}</span>
          <button
            type="button"
            onClick={() => setDownloadError(null)}
            className="font-medium underline ml-4"
          >
            Dismiss
          </button>
        </div>
      )}

      <main className="flex-1 px-6 py-5 max-w-[1600px] w-full mx-auto">
        {section === 'manager' && (
          <FileManagerWorkspace
            vfs={vfs}
            onUpdateVfs={setVfs}
            theme={theme}
            onToggleTheme={toggleTheme}
            kryptLockOpenSignal={kryptLockOpenSignal}
            onConsumeKryptLockSignal={() => setKryptLockOpenSignal(false)}
            placeJumpTarget={placeJumpTarget}
            onConsumePlaceJump={() => setPlaceJumpTarget(null)}
          />
        )}
        {section === 'builder' && (
          <DebPackageStudio
            config={debConfig}
            onChangeConfig={setDebConfig}
            onDownloadDeb={handleDownloadDeb}
            downloading={downloading}
            theme={theme}
            onToggleTheme={toggleTheme}
          />
        )}
        {section === 'install' && (
          <InstallGuideView
            config={debConfig}
            onDownloadDeb={handleDownloadDeb}
            downloading={downloading}
            theme={theme}
            onToggleTheme={toggleTheme}
          />
        )}
      </main>
    </div>
  );
}
