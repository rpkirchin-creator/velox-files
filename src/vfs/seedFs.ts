import type { VFSNode, VFSState } from '../types/vfs.ts';

const NOW_BASELINE = Date.now();
const DAY_MS = 24 * 60 * 60 * 1000;

function extOf(name: string, type: 'dir' | 'file'): string {
  if (type === 'dir') return '';
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).toLowerCase();
}

export function createSeedVFS(): VFSState {
  const nodes: Record<string, VFSNode> = {};
  const childrenMap: Record<string, string[]> = {};
  let seq = 1;

  const addNode = (
    parentId: string | null,
    name: string,
    type: 'dir' | 'file',
    opts?: {
      id?: string;
      size?: number;
      permissions?: string;
      owner?: string;
      group?: string;
      ageMs?: number;
      content?: string;
      trashed?: boolean;
      originalParentId?: string;
    }
  ): string => {
    const id = opts?.id ?? `n${seq++}`;
    const node: VFSNode = {
      id,
      name,
      parentId,
      type,
      size: opts?.size ?? (type === 'dir' ? 4096 : 1024),
      permissions: opts?.permissions ?? (type === 'dir' ? 'rwxr-xr-x' : 'rw-r--r--'),
      owner: opts?.owner ?? 'bernie',
      group: opts?.group ?? 'bernie',
      modifiedAt: NOW_BASELINE - (opts?.ageMs ?? ((seq % 45) * DAY_MS + (seq % 12) * 3600 * 1000)),
      ext: extOf(name, type),
      content: opts?.content,
      trashed: opts?.trashed,
      originalParentId: opts?.originalParentId,
    };
    nodes[id] = node;
    if (!childrenMap[id] && type === 'dir') {
      childrenMap[id] = [];
    }
    if (parentId) {
      if (!childrenMap[parentId]) childrenMap[parentId] = [];
      childrenMap[parentId].push(id);
    }
    return id;
  };

  // Root
  const rootId = addNode(null, '/', 'dir', { id: 'root', owner: 'root', group: 'root', ageMs: 30 * DAY_MS });

  // Top-level FHS directories
  const homeParentId = addNode(rootId, 'home', 'dir', { owner: 'root', group: 'root', ageMs: 30 * DAY_MS });
  const homeId = addNode(homeParentId, 'bernie', 'dir', { id: 'home-bernie', ageMs: 120000 });
  const bootId = addNode(rootId, 'boot', 'dir', { id: 'boot', owner: 'root', group: 'root', ageMs: 25 * DAY_MS });
  const devId = addNode(rootId, 'dev', 'dir', { id: 'dev', owner: 'root', group: 'root', ageMs: 25 * DAY_MS });
  const etcId = addNode(rootId, 'etc', 'dir', { id: 'etc', owner: 'root', group: 'root', ageMs: 25 * DAY_MS });
  const libId = addNode(rootId, 'lib', 'dir', { id: 'lib', owner: 'root', group: 'root', ageMs: 25 * DAY_MS });
  const procId = addNode(rootId, 'proc', 'dir', { id: 'proc', owner: 'root', group: 'root', ageMs: 60000 });
  const rootUserId = addNode(rootId, 'root', 'dir', { id: 'root-user', permissions: 'rwx------', owner: 'root', group: 'root', ageMs: 20 * DAY_MS });
  const sbinId = addNode(rootId, 'sbin', 'dir', { id: 'sbin', owner: 'root', group: 'root', ageMs: 25 * DAY_MS });
  const sysId = addNode(rootId, 'sys', 'dir', { id: 'sys', owner: 'root', group: 'root', ageMs: 60000 });
  const usrId = addNode(rootId, 'usr', 'dir', { id: 'usr', owner: 'root', group: 'root', ageMs: 25 * DAY_MS });
  const varId = addNode(rootId, 'var', 'dir', { id: 'var', owner: 'root', group: 'root', ageMs: 3600 * 1000 });
  const mntId = addNode(rootId, 'mnt', 'dir', { id: 'mnt', owner: 'root', group: 'root', ageMs: 12 * DAY_MS });
  const optId = addNode(rootId, 'opt', 'dir', { id: 'opt', owner: 'root', group: 'root', ageMs: 18 * DAY_MS });

  // /home/bernie standard directories
  const desktopId = addNode(homeId, 'Desktop', 'dir', { id: 'dir-desktop', ageMs: 2 * 3600 * 1000 });
  const docsId = addNode(homeId, 'Documents', 'dir', { id: 'dir-documents', ageMs: 1 * DAY_MS });
  const downloadsId = addNode(homeId, 'Downloads', 'dir', { id: 'dir-downloads', ageMs: 3 * 3600 * 1000 });
  const projectsId = addNode(homeId, 'Projects', 'dir', { id: 'dir-projects', ageMs: 1800 * 1000 });
  const picturesId = addNode(homeId, 'Pictures', 'dir', { id: 'dir-pictures', ageMs: 8 * DAY_MS });
  const videosId = addNode(homeId, 'Videos', 'dir', { id: 'dir-videos', ageMs: 14 * DAY_MS });

  // ~/.local/share/nautilus/Scripts + Trash + Ubuntu hidden dotfiles
  const dotConfigId = addNode(homeId, '.config', 'dir', { ageMs: 20 * DAY_MS });
  const dotSshId = addNode(homeId, '.ssh', 'dir', { permissions: 'rwx------', ageMs: 12 * DAY_MS });
  addNode(dotSshId, 'id_ed25519', 'file', {
    size: 464,
    permissions: 'rw-------',
    ageMs: 12 * DAY_MS,
    content: `-----BEGIN OPENSSH PRIVATE KEY-----\n# Protected workstation SSH identity for bernie@ubuntu-x86_64\n-----END OPENSSH PRIVATE KEY-----\n`,
  });
  addNode(dotSshId, 'id_ed25519.pub', 'file', {
    size: 102,
    ageMs: 12 * DAY_MS,
    content: `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIVeloxFilesBernieWorkstation bernie@ubuntu-x86_64\n`,
  });
  addNode(dotSshId, 'config', 'file', {
    size: 215,
    ageMs: 8 * DAY_MS,
    content: `Host github.com\n  HostName github.com\n  User git\n  IdentityFile ~/.ssh/id_ed25519\n`,
  });

  const dotGnupgId = addNode(homeId, '.gnupg', 'dir', { permissions: 'rwx------', ageMs: 15 * DAY_MS });
  addNode(dotGnupgId, 'gpg.conf', 'file', {
    size: 180,
    ageMs: 15 * DAY_MS,
    content: `use-agent\npinentry-mode loopback\n`,
  });

  addNode(homeId, '.bashrc', 'file', {
    size: 3771,
    ageMs: 18 * DAY_MS,
    content: `# ~/.bashrc: executed by bash(1) for non-login shells.\nexport NVM_DIR="$HOME/.nvm"\nexport PATH="$HOME/.local/bin:$PATH"\nalias ll='ls -alF'\n`,
  });
  addNode(homeId, '.profile', 'file', {
    size: 807,
    ageMs: 30 * DAY_MS,
    content: `# ~/.profile: executed by the command interpreter for login shells.\nif [ -d "$HOME/.local/bin" ]; then PATH="$HOME/.local/bin:$PATH"; fi\n`,
  });
  addNode(homeId, '.hidden', 'file', {
    size: 28,
    ageMs: 3 * DAY_MS,
    content: `velox-legacy.log\nsnap\n`,
  });
  addNode(homeId, 'velox-legacy.log', 'file', {
    size: 512,
    ageMs: 3 * DAY_MS,
    content: `# Listed in ~/.hidden — hidden by default until Hidden Files (Ctrl+H) is enabled\n`,
  });
  addNode(homeId, 'notes.txt~', 'file', {
    size: 320,
    ageMs: 2 * DAY_MS,
    content: `# Editor backup file (~ suffix) — hidden unless Show Hidden Files is enabled\n`,
  });

  const dotLocalId = addNode(homeId, '.local', 'dir', { ageMs: 10 * DAY_MS });
  const dotShareId = addNode(dotLocalId, 'share', 'dir', { ageMs: 10 * DAY_MS });
  const nautilusDirId = addNode(dotShareId, 'nautilus', 'dir', { ageMs: 2 * DAY_MS });
  const scriptsDirId = addNode(nautilusDirId, 'Scripts', 'dir', { id: 'dir-nautilus-scripts', ageMs: 3600 * 1000 });
  const trashRootId = addNode(dotShareId, 'Trash', 'dir', { ageMs: 4 * DAY_MS });
  const trashId = addNode(trashRootId, 'files', 'dir', { id: 'trash', ageMs: 4 * DAY_MS });

  // Populate /home/bernie/.local/share/nautilus/Scripts with Bernie's kryptLock & utility scripts
  addNode(scriptsDirId, 'kryptLock Encrypt (.klock)', 'file', {
    size: 842,
    permissions: 'rwxr-xr-x',
    ageMs: 3600 * 1000,
    content: `#!/usr/bin/env bash
# kryptLock Nautilus Script — Encrypt selected files with AES-256-GCM
set -euo pipefail
IFS=$'\\n'
for path in $NAUTILUS_SCRIPT_SELECTED_FILE_PATHS; do
  kryptlock encrypt --cipher aes-256-gcm --in "$path" --out "\${path}.klock"
done
`,
  });

  addNode(scriptsDirId, 'kryptLock Decrypt', 'file', {
    size: 790,
    permissions: 'rwxr-xr-x',
    ageMs: 3600 * 1000,
    content: `#!/usr/bin/env bash
# kryptLock Nautilus Script — Decrypt .klock archives back to original filenames
set -euo pipefail
IFS=$'\\n'
for path in $NAUTILUS_SCRIPT_SELECTED_FILE_PATHS; do
  kryptlock decrypt --in "$path"
done
`,
  });

  addNode(scriptsDirId, 'kryptLock Verify SHA-256', 'file', {
    size: 615,
    permissions: 'rwxr-xr-x',
    ageMs: 2 * DAY_MS,
    content: `#!/usr/bin/env bash
# kryptLock Integrity Script — Compute SHA-256 checksums for selected entries
IFS=$'\\n'
for path in $NAUTILUS_SCRIPT_SELECTED_FILE_PATHS; do
  sha256sum "$path"
done
`,
  });

  addNode(scriptsDirId, 'kryptLock Shred (Secure Wipe)', 'file', {
    size: 540,
    permissions: 'rwxr-xr-x',
    ageMs: 5 * DAY_MS,
    content: `#!/usr/bin/env bash
# kryptLock Secure Wipe — 3-pass overwrite + unlink
IFS=$'\\n'
for path in $NAUTILUS_SCRIPT_SELECTED_FILE_PATHS; do
  shred -uzn 3 "$path"
done
`,
  });

  addNode(scriptsDirId, 'Open Terminal in Folder', 'file', {
    size: 310,
    permissions: 'rwxr-xr-x',
    ageMs: 7 * DAY_MS,
    content: `#!/usr/bin/env bash
TARGET="\${NAUTILUS_SCRIPT_CURRENT_URI#file://}"
gnome-terminal --working-directory="$TARGET"
`,
  });

  // Desktop files
  addNode(desktopId, 'velox-files.desktop', 'file', {
    size: 412,
    permissions: 'rwxr-xr-x',
    ageMs: 2 * 3600 * 1000,
    content: `[Desktop Entry]\nName=Velox Files\nExec=/usr/bin/velox-files %U\nIcon=system-file-manager\nType=Application\nMimeType=inode/directory;\n`,
  });
  addNode(desktopId, 'bernie-workstation-notes.md', 'file', {
    size: 2840,
    ageMs: 1800 * 1000,
    content: `# Bernie Workstation Notes (x86_64 · Node v20.20.2 · npm 10.8.2)\n- Installed velox-files_1.5.0_amd64.deb with Suggests: kryptlock, zenity, openssl\n- Connected kryptLock (/usr/bin/kryptlock) via Ctrl+Shift+K & ~/.config/velox-files/kryptlock.json\n- Synced executable kryptLock helpers to /home/bernie/.local/share/nautilus/Scripts\n- Customized hotkeys via Keyboard Shortcut Manager (Ctrl+K -> ~/.config/velox-files/shortcuts.json)\n- Enabled Split View (F3), Ctrl+H dotfiles, Ctrl+Shift+H system files & SQLite FTS5 indexing\n`,
  });
  addNode(desktopId, 'todo-reminders.txt', 'file', {
    size: 640,
    ageMs: 900 * 1000,
    content: `1. Test *.txt glob search in Velox Files\n2. Encrypt backup keys with kryptLock right-click Script\n3. Build amd64 .deb package for Ubuntu workstation\n`,
  });

  // Documents
  const specsDir = addNode(docsId, 'Architecture', 'dir', { ageMs: 1 * DAY_MS });
  addNode(docsId, 'kryptlock-usage.txt', 'file', {
    size: 1280,
    ageMs: 5400 * 1000,
    content: `kryptLock CLI Quick Reference\n----------------------------\nEncrypt: kryptlock encrypt --cipher aes-256-gcm --in file.txt\nDecrypt: kryptlock decrypt --in file.txt.klock\n`,
  });
  addNode(docsId, 'release-changelog.txt', 'file', {
    size: 1940,
    ageMs: 3 * DAY_MS,
    content: `Velox Files v1.5.0 Changelog\n- Virtualized collapsible tree\n- Pausable/stoppable SQLite FTS5 indexer\n- Email To context menu action & Hover Mini Preview\n`,
  });
  addNode(specsDir, 'nautilus-comparison-benchmark.csv', 'file', {
    size: 18420,
    ageMs: 4 * 3600 * 1000,
    content: `operation,nautilus_46_ms,velox_files_ms,speedup\nsearch_10k_files,412.5,1.4,294x\nvirtualized_tree_render,unsupported,3.1,native\ncontext_nautilus_scripts,yes,yes,1.0x\n`,
  });
  addNode(specsDir, 'kryptLock-key-recovery.klock', 'file', {
    size: 4096,
    ageMs: 2 * DAY_MS,
    content: `KRYPTLOCKv2::AES-256-GCM::ENCRYPTED_PAYLOAD`,
  });
  addNode(specsDir, 'debian-packaging-checklist.md', 'file', {
    size: 5120,
    ageMs: 3 * DAY_MS,
    content: `# Debian Policy Checklist (amd64 / x86_64)\n1. Build with Node v20.20.2 & npm 10.8.2\n2. Validate DEBIAN/control fields (Depends, Recommends, Suggests: kryptlock, zenity, openssl)\n3. Build with dpkg-deb --build --root-owner-group\n4. Verify /home/bernie/.local/share/nautilus/Scripts & ~/.config/velox-files/kryptlock.json\n5. Verify ~/.config/velox-files/shortcuts.json persistence & Gtk.Application accelerators\n`,
  });

  const taxDir = addNode(docsId, 'Invoices-2026', 'dir', { ageMs: 6 * DAY_MS });
  for (let m = 1; m <= 10; m++) {
    addNode(taxDir, `cloud-infra-2026-${String(m).padStart(2, '0')}.pdf`, 'file', {
      size: 94000 + m * 3100,
      ageMs: m * 4 * DAY_MS,
    });
  }

  // Downloads
  addNode(downloadsId, 'velox-files_1.5.0_amd64.deb', 'file', {
    size: 31420,
    ageMs: 900 * 1000,
    content: 'Debian binary package (format 2.0) — velox-files 1.5.0 amd64',
  });
  addNode(downloadsId, 'ubuntu-24.04.3-desktop-amd64.iso', 'file', {
    size: 5942108160,
    ageMs: 12 * DAY_MS,
  });
  addNode(downloadsId, 'gtk4-theme-yaru-compact.tar.gz', 'file', {
    size: 1482900,
    ageMs: 5 * DAY_MS,
  });
  addNode(downloadsId, 'kryptLock-cli-1.4.2-x86_64.deb', 'file', {
    size: 2480190,
    ageMs: 1 * DAY_MS,
    content: 'kryptLock x86_64 Debian installer package',
  });

  // Projects/velox-files & kryptLock
  const veloxRepo = addNode(projectsId, 'velox-files', 'dir', { ageMs: 600 * 1000 });
  const veloxSrc = addNode(veloxRepo, 'src', 'dir', { ageMs: 600 * 1000 });
  const veloxDeb = addNode(veloxRepo, 'debian', 'dir', { ageMs: 1200 * 1000 });
  addNode(veloxRepo, 'package.json', 'file', {
    size: 1120,
    ageMs: 600 * 1000,
    content: `{\n  "name": "velox-files",\n  "version": "1.5.0",\n  "engines": {\n    "node": "20.20.2",\n    "npm": "10.8.2"\n  }\n}\n`,
  });
  addNode(veloxRepo, 'README.md', 'file', {
    size: 4280,
    ageMs: 600 * 1000,
    content: `# Velox Files (amd64 / x86_64)\nHigh-efficiency GTK4 + Libadwaita & SQLite FTS5 file manager for Ubuntu.\n- Virtualized tree + Dual-Pane Split View (F3) + Multi-Select + Async Copy/Conflict Dialog\n- Hidden files (Ctrl+H), System files (Ctrl+Shift+H), Bulk Rename (Shift+F2), File Compare (Ctrl+Shift+C)\n- Integrated KryptLock Vault & Ubuntu App Bridge (Ctrl+Shift+K) + Keyboard Shortcut Manager (Ctrl+K)\n- Nautilus Scripts in ~/.local/share/nautilus/Scripts + Email To (xdg-email)\n`,
  });
  addNode(veloxRepo, '.gitignore', 'file', {
    size: 185,
    ageMs: 600 * 1000,
    content: `node_modules/\ndist/\n*.deb\n.env.local\n__pycache__/\n`,
  });
  addNode(veloxRepo, '.env.local', 'file', {
    size: 140,
    ageMs: 600 * 1000,
    content: `VELOX_INDEX_MODE=fts5-trigram\nNAUTILUS_SCRIPTS_DIR=/home/bernie/.local/share/nautilus/Scripts\n`,
  });
  addNode(veloxRepo, 'CHANGELOG.v1.2.txt', 'file', {
    size: 420,
    ageMs: 5 * DAY_MS,
    content: `Velox Files v1.2.0\n- Virtualized directory tree sidebar\n- SQLite FTS5 trigram search engine\n- Nautilus Scripts menu integration\n- GTK4 single-pane browser\n`,
  });
  addNode(veloxRepo, 'CHANGELOG.v1.3.txt', 'file', {
    size: 610,
    ageMs: 600 * 1000,
    content: `Velox Files v1.5.0\n- Virtualized directory tree sidebar\n- Pausable/stoppable SQLite FTS5 trigram + *.txt glob search\n- Nautilus Scripts menu integration (kryptLock) + Email To\n- Dual-Pane Split View (F3), Ctrl+H hidden files, Bulk Rename & File Compare\n- Light and Dark Adwaita theme switch\n`,
  });
  addNode(veloxSrc, 'app_window.py', 'file', {
    size: 15820,
    ageMs: 600 * 1000,
    content: `import gi\ngi.require_version("Gtk", "4.0")\nfrom gi.repository import Adw, Gtk, Gio\n\nclass VeloxWindow(Adw.ApplicationWindow):\n    """Virtualized Gtk.TreeListModel + Nautilus Scripts submenu."""\n`,
  });
  addNode(veloxSrc, 'trigram_index.py', 'file', {
    size: 7420,
    ageMs: 900 * 1000,
    content: `import sqlite3\n\n# Real-time FTS5 trigram tokenizer for name, path, and file contents\nSCHEMA = "CREATE VIRTUAL TABLE entries_fts USING fts5(name, path, content, tokenize='trigram');"\n`,
  });
  addNode(veloxDeb, 'control', 'file', {
    size: 520,
    ageMs: 1200 * 1000,
    content: `Package: velox-files\nVersion: 1.5.0\nArchitecture: amd64\nMaintainer: Bernie <bernie@veloxfiles.org>\nDepends: python3, python3-gi, gir1.2-gtk-4.0, gir1.2-adw-1\n`,
  });

  const kryptRepo = addNode(projectsId, 'kryptLock', 'dir', { ageMs: 2 * 3600 * 1000 });
  addNode(kryptRepo, 'Cargo.toml', 'file', {
    size: 640,
    ageMs: 2 * 3600 * 1000,
    content: `[package]\nname = "kryptlock"\nversion = "1.4.2"\nedition = "2021"\n# AES-256-GCM CLI invoked by Nautilus Scripts\n`,
  });
  addNode(kryptRepo, 'README.md', 'file', {
    size: 2420,
    ageMs: 2 * 3600 * 1000,
    content: `# kryptLock\nFast AES-256-GCM encryption, decryption, SHA-256 verification & secure shredding utility.\n\n## Velox Files Integration\n- Top-left KryptLock icon & toolbar button (Ctrl+Shift+K) open KryptLock Vault & App Bridge\n- Native GTK4 right-click KryptLock submenu reads ~/.config/velox-files/kryptlock.json (/usr/bin/kryptlock)\n- Synced Nautilus Scripts installed in /home/bernie/.local/share/nautilus/Scripts\n`,
  });
  addNode(kryptRepo, 'vault-config.toml', 'file', {
    size: 420,
    ageMs: 3 * 3600 * 1000,
    content: `cipher = "aes-256-gcm"\nkdf = "argon2id"\nmemory_kib = 65536\nshred_passes = 3\nverify_hmac = true\n`,
  });
  addNode(kryptRepo, 'vault-config.prod.toml', 'file', {
    size: 485,
    ageMs: 1800 * 1000,
    content: `cipher = "aes-256-gcm"\nkdf = "argon2id"\nmemory_kib = 262144\nshred_passes = 7\nverify_hmac = true\naudit_log = "/var/log/kryptlock.log"\n`,
  });

  // Pictures & Videos
  addNode(picturesId, 'ubuntu-wallpaper-4k.png', 'file', { size: 4820190, ageMs: 8 * DAY_MS });
  addNode(videosId, 'velox-search-demo-60fps.mkv', 'file', { size: 158290120, ageMs: 14 * DAY_MS });

  // Config & Trashed sample items
  const gtk3Dir = addNode(dotConfigId, 'gtk-3.0', 'dir', { ageMs: 20 * DAY_MS });
  addNode(gtk3Dir, 'bookmarks', 'file', {
    size: 210,
    ageMs: 20 * DAY_MS,
    content: `file:///home/bernie/Projects\nfile:///home/bernie/Documents\nfile:///home/bernie/.local/share/nautilus/Scripts\nfile:///mnt/nvme-work\n`,
  });
  addNode(trashId, 'old-nautilus-extension.py', 'file', {
    size: 1920,
    trashed: true,
    originalParentId: projectsId,
    ageMs: 4 * DAY_MS,
    content: `# Deprecated extension replaced by Velox Files\n`,
  });

  // /etc configs
  const aptDir = addNode(etcId, 'apt', 'dir', { owner: 'root', group: 'root' });
  const sourcesDir = addNode(aptDir, 'sources.list.d', 'dir', { owner: 'root', group: 'root' });
  addNode(sourcesDir, 'ubuntu.sources', 'file', {
    size: 620,
    owner: 'root',
    group: 'root',
    content: `Types: deb\nURIs: http://archive.ubuntu.com/ubuntu/\nSuites: noble noble-updates noble-security\nComponents: main restricted universe multiverse\n`,
  });
  addNode(etcId, 'os-release', 'file', {
    size: 380,
    owner: 'root',
    group: 'root',
    content: `PRETTY_NAME="Ubuntu 24.04.3 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\n`,
  });

  // /usr & /var & /mnt/nvme-work
  const usrBin = addNode(usrId, 'bin', 'dir', { owner: 'root', group: 'root' });
  const usrShare = addNode(usrId, 'share', 'dir', { owner: 'root', group: 'root' });
  const usrApps = addNode(usrShare, 'applications', 'dir', { owner: 'root', group: 'root' });
  addNode(usrBin, 'velox-files', 'file', { size: 15800, permissions: 'rwxr-xr-x', owner: 'root', group: 'root' });
  addNode(usrBin, 'kryptlock', 'file', { size: 1840200, permissions: 'rwxr-xr-x', owner: 'root', group: 'root' });
  addNode(usrApps, 'org.velox.Files.desktop', 'file', { size: 420, owner: 'root', group: 'root' });

  const varLog = addNode(varId, 'log', 'dir', { owner: 'root', group: 'adm', ageMs: 3600 * 1000 });
  const aptLog = addNode(varLog, 'apt', 'dir', { owner: 'root', group: 'adm', ageMs: 3600 * 1000 });
  addNode(aptLog, 'history.log', 'file', {
    size: 42190,
    owner: 'root',
    group: 'adm',
    ageMs: 3600 * 1000,
    content: `Start-Date: 2026-11-23  02:14:11\nCommandline: apt install ./velox-files_1.5.0_amd64.deb\nInstall: velox-files:amd64 (1.5.0)\nEnd-Date: 2026-11-23  02:14:13\n`,
  });

  const nvmeWork = addNode(mntId, 'nvme-work', 'dir', { id: 'mnt-nvme', ageMs: 2 * DAY_MS });
  const buildsDir = addNode(nvmeWork, 'deb-builds', 'dir', { ageMs: 1800 * 1000 });
  addNode(buildsDir, 'velox-files_1.5.0_amd64.deb', 'file', { size: 31420, ageMs: 1800 * 1000 });
  addNode(optId, 'velox-index-cache', 'dir', { owner: 'root', group: 'root' });

  // Populate Ubuntu system directories (/boot, /proc, /sys, /dev, /lib, /sbin, /root)
  addNode(bootId, 'vmlinuz-6.8.0-48-generic', 'file', { size: 14928000, owner: 'root', group: 'root' });
  addNode(bootId, 'initrd.img-6.8.0-48-generic', 'file', { size: 68420100, owner: 'root', group: 'root' });
  addNode(procId, 'cpuinfo', 'file', { size: 0, permissions: 'r--r--r--', owner: 'root', group: 'root', content: `processor\t: 0\nmodel name\t: x86_64 Workstation CPU\n` });
  addNode(procId, 'meminfo', 'file', { size: 0, permissions: 'r--r--r--', owner: 'root', group: 'root', content: `MemTotal:       32768000 kB\nMemAvailable:   24512000 kB\n` });
  addNode(devId, 'nvme0n1p2', 'file', { size: 0, permissions: 'rw-rw----', owner: 'root', group: 'disk' });
  addNode(libId, 'x86_64-linux-gnu', 'dir', { owner: 'root', group: 'root' });
  addNode(sbinId, 'dpkg-reconfigure', 'file', { size: 42100, permissions: 'rwxr-xr-x', owner: 'root', group: 'root' });
  addNode(sysId, 'class', 'dir', { owner: 'root', group: 'root' });
  addNode(rootUserId, '.bashrc', 'file', { size: 3106, permissions: 'rw-r--r--', owner: 'root', group: 'root' });

  // Large directory tree stress benchmark: /home/bernie/Projects/large-monorepo (1,000+ dirs, 6,000+ files)
  const monorepoId = addNode(projectsId, 'large-monorepo', 'dir', { ageMs: 3 * 3600 * 1000 });
  const domains = [
    'auth', 'billing', 'crypto', 'daemon', 'events', 'fs-watch', 'gtk-ui', 'index-fts',
    'ipc-dbus', 'krypt-bridge', 'mime', 'network', 'pkg-deb', 'queue', 'search', 'storage',
    'sync', 'telemetry', 'thumbs', 'vfs-core',
  ];
  const layers = ['api', 'core', 'handlers', 'models', 'tests', 'scripts', 'docs'];
  const subServices = ['v1', 'v2', 'internal', 'adapters', 'fixtures'];

  for (let d = 0; d < domains.length; d++) {
    const dom = domains[d];
    const domId = addNode(monorepoId, `pkg-${dom}`, 'dir', { ageMs: (d % 10) * DAY_MS });
    for (let l = 0; l < layers.length; l++) {
      const layer = layers[l];
      const layerId = addNode(domId, layer, 'dir', { ageMs: ((d + l) % 15) * DAY_MS });
      for (let s = 0; s < subServices.length; s++) {
        const subId = addNode(layerId, subServices[s], 'dir', { ageMs: ((d + s) % 20) * DAY_MS });
        const ageMs = (d + l + s) % 6 === 0 ? 2 * 3600 * 1000 : ((d * 3 + l + s) % 35) * DAY_MS;
        addNode(subId, `${dom}_${layer}_${subServices[s]}.ts`, 'file', {
          size: 3200 + (d * 310 + s * 140),
          ageMs,
          content:
            d % 4 === 0
              ? `// ${dom} ${layer} module — integrates kryptLock & trigram search index\nexport const moduleName = "${dom}/${layer}/${subServices[s]}";\n`
              : undefined,
        });
        addNode(subId, `${dom}_${layer}_${subServices[s]}.spec.py`, 'file', {
          size: 1850 + (l * 210),
          ageMs,
        });
      }
    }
  }

  return {
    nodes,
    childrenMap,
    rootId,
    homeId,
    trashId,
    scriptsDirId,
  };
}
