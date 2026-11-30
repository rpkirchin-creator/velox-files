import { useState } from 'react';
import { Check, Copy, Download, Moon, Sun } from 'lucide-react';
import type { DebBuildConfig } from '../types/deb.ts';
import { sanitizePackageName, sanitizeVersion } from '../deb/debTemplates.ts';

interface InstallGuideViewProps {
  config: DebBuildConfig;
  onDownloadDeb: () => void;
  downloading: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function InstallGuideView({
  config,
  onDownloadDeb,
  downloading,
  theme,
  onToggleTheme,
}: InstallGuideViewProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const pkg = sanitizePackageName(config.packageName);
  const ver = sanitizeVersion(config.version);
  const filename = `${pkg}_${ver}_${config.architecture}.deb`;

  const copyBlock = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1600);
  };

  const installCmd = `sudo apt update\nsudo apt install -y ./${filename}`;
  const verifyCmd = `uname -m  # x86_64\nnode -v   # v20.20.2\nnpm -v    # 10.8.2\ndpkg-deb --info ${filename}\n/usr/share/${pkg}/indexer.py --rebuild --root "$HOME"\n/usr/share/${pkg}/indexer.py --query "*.txt"`;
  const indexerControlCmd = `/usr/share/${pkg}/indexer.py --pause   # Pause indexing (SIGUSR1)\n/usr/share/${pkg}/indexer.py --resume  # Resume indexing (SIGUSR2)\n/usr/share/${pkg}/indexer.py --stop    # Stop background indexer`;

  const vscodeDepsCmd = `# 1. Ubuntu x86_64 system & GTK4 runtime dependencies
sudo apt update
sudo apt install -y dpkg-dev python3 python3-gi gir1.2-gtk-4.0 gir1.2-adw-1 xdg-utils openssl zenity

# 2. Match Node v20.20.2 & npm 10.8.2 (via nvm)
nvm install 20.20.2 && nvm use 20.20.2
npm install -g npm@10.8.2

# 3. Install project dependencies & open in VS Code
npm install
code .`;

  const vscodeRebuildCmd = `# Type-check, build, and run locally (Node v20.20.2 / npm 10.8.2)
npm run lint
npm run build
npm run dev   # Launches Express + Vite via tsx on port 3000

# Or unpack & edit the .deb package directly in VS Code, then recompile:
dpkg-deb -R ${filename} ./${pkg}-src
code ./${pkg}-src
python3 -m py_compile ./${pkg}-src/usr/bin/${pkg} ./${pkg}-src/usr/share/${pkg}/indexer.py
chmod 0755 ./${pkg}-src/usr/bin/${pkg} ./${pkg}-src/usr/share/${pkg}/indexer.py ./${pkg}-src/DEBIAN/postinst ./${pkg}-src/DEBIAN/prerm
dpkg-deb --build --root-owner-group ./${pkg}-src ${filename}`;

  const projectFiles = [
    { path: 'src/components/FileManagerWorkspace.tsx', role: 'Split View (F3), Ctrl+H hidden/system files, Multi-Select, Hover Preview, Indexer controls' },
    { path: 'src/components/KryptLockModal.tsx', role: 'KryptLock Vault & App Bridge (AES-256-GCM encrypt/decrypt, CLI templates & Nautilus Script sync)' },
    { path: 'src/crypto/kryptLockCrypto.ts', role: 'Web Crypto AES-256-GCM + PBKDF2-SHA256 engine, SHA-256 digest & script generator' },
    { path: 'src/components/ShortcutManagerModal.tsx', role: 'Keyboard Shortcut Manager (Ctrl+K live key capture, conflicts & shortcuts.json export)' },
    { path: 'src/shortcuts/shortcutRegistry.ts', role: 'Action registry syncing browser hotkeys and GTK4 accelerator strings' },
    { path: 'src/components/BulkRenameModal.tsx', role: 'Regex Find/Replace, Sequential Numbering, Prefix/Suffix & Case Bulk Rename' },
    { path: 'src/components/FileCompareModal.tsx', role: 'Side-by-side & unified LCS diff viewer with fingerprint/metadata check' },
    { path: 'src/components/ConflictModal.tsx', role: 'Overwrite / Skip / Keep Both / Apply-to-all modal for async transfers' },
    { path: 'src/components/VirtualizedTree.tsx', role: 'Windowed collapsible/expandable folder tree for large directories' },
    { path: 'src/components/ContextMenu.tsx', role: 'Right-click menu, KryptLock actions, ~/.local/share/nautilus/Scripts, Email To, Compare' },
    { path: 'src/vfs/trigramIndex.ts', role: 'Real-time name + content trigram index and *.txt glob parser' },
    { path: 'src/deb/debTemplates.ts', role: 'GTK4 Python app (/usr/bin/velox-files), indexer.py, DEBIAN/control, README.md' },
    { path: 'server.ts', role: 'Express server running dpkg-deb --build & streaming .deb downloads' },
    { path: '.vscode/tasks.json', role: 'VS Code Ctrl+Shift+B build, lint, and dev server tasks' },
  ];

  const comparisons = [
    {
      capability: 'Virtualized Tree & Split View (F3)',
      nautilus: 'Single pane only; no dual-pane split view in GNOME Files',
      velox: 'Virtualized Gtk.TreeListModel sidebar + F3 Dual-Pane Split View + Ctrl+H dotfiles / system toggle',
    },
    {
      capability: 'KryptLock Encryption & App Bridge',
      nautilus: 'No native file vault, passphrase dialog, or CLI bridge UI',
      velox: 'Ctrl+Shift+K KryptLock Vault (AES-256-GCM), right-click KryptLock submenu, OpenSSL fallback & Nautilus Script sync',
    },
    {
      capability: 'Async Copy, Conflict Dialog & Compare',
      nautilus: 'No built-in file diff or bulk regex rename tool',
      velox: 'Non-blocking async copy queue with Conflict Dialog, Bulk Rename (Shift+F2), and SHA-256 + Diff Compare',
    },
    {
      capability: 'Nautilus Scripts, Email To & Hotkeys',
      nautilus: 'Uses ~/.local/share/nautilus/scripts; fixed keybindings',
      velox: 'Multi-select Scripts (~/.local/share/nautilus/Scripts), Email To, and Ctrl+K Keyboard Shortcut Manager',
    },
    {
      capability: 'Pausable Search & Wildcards',
      nautilus: 'Background Tracker indexing cannot be paused inline from UI',
      velox: 'Real-time SQLite FTS5 trigram + glob (*.txt) search with Pause / Resume / Stop controls & Hover Preview',
    },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Install &amp; Edit {pkg} (Ubuntu x86_64)</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Install <code className="font-mono text-slate-800 dark:text-slate-200">{filename}</code> via APT or edit
            and recompile the workspace and <code className="font-mono text-slate-800 dark:text-slate-200">.deb</code>{' '}
            package directly in VS Code.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
            className="p-2 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={onDownloadDeb}
            disabled={downloading}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#C2410C] text-white rounded-md hover:bg-[#9A3412] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>{downloading ? 'Building .deb...' : `Download ${filename}`}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">01. Install .deb &amp; Pause/Stop Indexer</h3>
            <button
              type="button"
              onClick={() => copyBlock('install', `${installCmd}\n\n${indexerControlCmd}`)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            >
              {copiedId === 'install' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'install' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="bg-slate-950 text-slate-100 rounded-lg p-3.5 text-xs font-mono overflow-x-auto leading-relaxed">
            {`${installCmd}\n\n# Pause, resume, or stop SQLite FTS5 indexing anytime\n${indexerControlCmd}`}
          </pre>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">02. Verify Toolchain &amp; Glob Search</h3>
            <button
              type="button"
              onClick={() => copyBlock('verify', verifyCmd)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            >
              {copiedId === 'verify' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'verify' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="bg-slate-950 text-slate-100 rounded-lg p-3.5 text-xs font-mono overflow-x-auto leading-relaxed">
            {verifyCmd}
          </pre>
        </div>
      </div>

      {/* VS Code Editing, Dependencies & Recompilation Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">03. VS Code Setup &amp; Dependencies</h3>
            <button
              type="button"
              onClick={() => copyBlock('vscode-deps', vscodeDepsCmd)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            >
              {copiedId === 'vscode-deps' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'vscode-deps' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="bg-slate-950 text-slate-100 rounded-lg p-3.5 text-xs font-mono overflow-x-auto leading-relaxed">
            {vscodeDepsCmd}
          </pre>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Recommended VS Code extensions are preconfigured in <code className="font-mono">.vscode/extensions.json</code>{' '}
            (ESLint, Tailwind CSS, Pylance) with build tasks in <code className="font-mono">.vscode/tasks.json</code> (<kbd className="font-mono">Ctrl+Shift+B</kbd>).
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">04. Edit &amp; Recompile App or .deb</h3>
            <button
              type="button"
              onClick={() => copyBlock('vscode-rebuild', vscodeRebuildCmd)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            >
              {copiedId === 'vscode-rebuild' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'vscode-rebuild' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="bg-slate-950 text-slate-100 rounded-lg p-3.5 text-xs font-mono overflow-x-auto leading-relaxed">
            {vscodeRebuildCmd}
          </pre>
        </div>
      </div>

      {/* Key Source Files Map */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Workspace Source Map for VS Code</h3>
        </div>
        <table className="w-full text-left border-collapse text-sm">
          <thead className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-400">
            <tr>
              <th className="py-2.5 px-5 w-80">File Path</th>
              <th className="py-2.5 px-5">Responsibility</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-[13px]">
            {projectFiles.map((f) => (
              <tr key={f.path}>
                <td className="py-2.5 px-5 font-mono text-xs text-[#C2410C] dark:text-orange-400">{f.path}</td>
                <td className="py-2.5 px-5 text-slate-700 dark:text-slate-300">{f.role}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Architecture Comparison vs. Stock GNOME Nautilus</h3>
        </div>
        <table className="w-full text-left border-collapse text-sm">
          <thead className="bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-400">
            <tr>
              <th className="py-2.5 px-5 w-56">Subsystem</th>
              <th className="py-2.5 px-5">Stock Nautilus (Files)</th>
              <th className="py-2.5 px-5">{pkg} (.deb)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-[13px]">
            {comparisons.map((row) => (
              <tr key={row.capability}>
                <td className="py-3 px-5 font-medium text-slate-900 dark:text-slate-100 align-top">{row.capability}</td>
                <td className="py-3 px-5 text-slate-600 dark:text-slate-400 align-top">{row.nautilus}</td>
                <td className="py-3 px-5 text-slate-900 dark:text-slate-200 align-top">{row.velox}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
