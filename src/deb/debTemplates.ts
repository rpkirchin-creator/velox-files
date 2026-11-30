import type { DebBuildConfig, DebVirtualFile } from '../types/deb.ts';

export function sanitizePackageName(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9+.-]/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.length >= 2 ? cleaned.slice(0, 48) : 'velox-files';
}

export function sanitizeVersion(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9.+~:-]/g, '');
  return cleaned.length >= 1 ? cleaned.slice(0, 24) : '1.5.0';
}

function resolveAppId(pkg: string): string {
  if (pkg === 'velox-files') return 'org.velox.Files';
  const slug = pkg.replace(/[^a-zA-Z0-9]/g, '') || 'Files';
  return `org.velox.${slug}`;
}

function buildIndexerPy(cfg: DebBuildConfig): string {
  const pkg = sanitizePackageName(cfg.packageName);
  const contentEnabled = cfg.indexFileContent ? 'True' : 'False';
  return `#!/usr/bin/env python3
"""
${pkg} SQLite FTS5 Trigram Search Indexer (x86_64 / Ubuntu)
Supports real-time name & content indexing, wildcard globs (*.txt), and pause/stop process control.
"""

from __future__ import annotations

import argparse
import fnmatch
import os
import signal
import sqlite3
import sys
import threading
import time
from pathlib import Path

CACHE_DIR = Path.home() / ".cache" / "${pkg}"
DEFAULT_DB = CACHE_DIR / "index.db"
PID_FILE = CACHE_DIR / "indexer.pid"
STATE_FILE = CACHE_DIR / "indexer.state"
MAX_CONTENT_BYTES = 262144  # 256 KB per text file
TEXT_EXTS = {
    "txt", "md", "py", "sh", "ts", "tsx", "js", "json", "yaml", "yml",
    "toml", "ini", "conf", "cfg", "c", "h", "rs", "csv", "log", "xml", "desktop",
}
SKIP_DIRS = {
    ".git", "node_modules", "__pycache__", ".cache", ".cargo",
    ".rustup", "proc", "sys", "dev", "run",
}


def read_text_snippet(filepath: str, size: int) -> str:
    if size <= 0 or size > MAX_CONTENT_BYTES:
        return ""
    _, ext = os.path.splitext(filepath)
    if ext.lstrip(".").lower() not in TEXT_EXTS:
        return ""
    try:
        with open(filepath, "rb") as fh:
            raw = fh.read(32768)
        if b"\\x00" in raw:
            return ""
        return raw.decode("utf-8", errors="ignore")
    except OSError:
        return ""


class TrigramIndex:
    def __init__(self, db_path: Path = DEFAULT_DB, index_content: bool = ${contentEnabled}) -> None:
        self.db_path = db_path
        self.index_content = index_content
        self.paused = threading.Event()
        self.stopped = threading.Event()
        self._lock = threading.Lock()
        try:
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
            self.conn = sqlite3.connect(str(self.db_path), timeout=2.0, check_same_thread=False)
            self.conn.execute("PRAGMA busy_timeout=1500;")
            self.conn.execute("PRAGMA journal_mode=WAL;")
            self.conn.execute("PRAGMA synchronous=NORMAL;")
            self.conn.execute("PRAGMA temp_store=MEMORY;")
            self._init_schema()
        except sqlite3.Error:
            self.conn = sqlite3.connect(":memory:", check_same_thread=False)
            self._init_schema()

    def _write_state(self, state: str) -> None:
        try:
            STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
            STATE_FILE.write_text(f"{state}\\n", encoding="utf-8")
        except OSError:
            pass

    def pause(self) -> None:
        self.paused.set()
        self._write_state("paused")

    def resume(self) -> None:
        self.paused.clear()
        self._write_state("active")

    def stop(self) -> None:
        self.stopped.set()
        self._write_state("stopped")

    def _init_schema(self) -> None:
        self.conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS entries (
                id INTEGER PRIMARY KEY,
                path TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                parent TEXT NOT NULL,
                ext TEXT NOT NULL,
                is_dir INTEGER NOT NULL,
                size INTEGER NOT NULL,
                mtime REAL NOT NULL,
                content TEXT NOT NULL DEFAULT ''
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
                name,
                path,
                content,
                content='entries',
                content_rowid='id',
                tokenize='trigram'
            );

            CREATE TRIGGER IF NOT EXISTS entries_ai AFTER INSERT ON entries BEGIN
                INSERT INTO entries_fts(rowid, name, path, content)
                VALUES (new.id, new.name, new.path, new.content);
            END;

            CREATE TRIGGER IF NOT EXISTS entries_ad AFTER DELETE ON entries BEGIN
                INSERT INTO entries_fts(entries_fts, rowid, name, path, content)
                VALUES('delete', old.id, old.name, old.path, old.content);
            END;

            CREATE TRIGGER IF NOT EXISTS entries_au AFTER UPDATE ON entries BEGIN
                INSERT INTO entries_fts(entries_fts, rowid, name, path, content)
                VALUES('delete', old.id, old.name, old.path, old.content);
                INSERT INTO entries_fts(rowid, name, path, content)
                VALUES (new.id, new.name, new.path, new.content);
            END;

            CREATE INDEX IF NOT EXISTS idx_entries_parent ON entries(parent);
            CREATE INDEX IF NOT EXISTS idx_entries_ext ON entries(ext);
            CREATE INDEX IF NOT EXISTS idx_entries_mtime ON entries(mtime);
            """
        )
        self.conn.commit()

    def upsert_path(self, full_path: str) -> None:
        if self.paused.is_set() or self.stopped.is_set():
            return
        try:
            st = os.lstat(full_path)
        except OSError:
            self.remove_path(full_path)
            return
        is_dir = int(os.path.isdir(full_path))
        name = os.path.basename(full_path) or full_path
        parent = os.path.dirname(full_path)
        _, ext = os.path.splitext(name)
        ext_clean = "" if is_dir else ext.lstrip(".").lower()
        body = "" if (is_dir or not self.index_content) else read_text_snippet(full_path, st.st_size)
        with self._lock:
            self.conn.execute(
                "INSERT OR REPLACE INTO entries(path, name, parent, ext, is_dir, size, mtime, content) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (full_path, name, parent, ext_clean, is_dir, 0 if is_dir else st.st_size, st.st_mtime, body),
            )
            self.conn.commit()

    def remove_path(self, full_path: str) -> None:
        if self.paused.is_set() or self.stopped.is_set():
            return
        with self._lock:
            self.conn.execute("DELETE FROM entries WHERE path = ? OR path LIKE ?;", (full_path, f"{full_path.rstrip('/')}/%"))
            self.conn.commit()

    def rebuild(self, roots: list[str]) -> tuple[int, float]:
        t0 = time.perf_counter()
        self.stopped.clear()
        self._write_state("active")
        batch: list[tuple[str, str, str, str, int, int, float, str]] = []
        with self._lock:
            self.conn.execute("DELETE FROM entries;")
            self.conn.commit()

        for root in roots:
            if self.stopped.is_set():
                break
            root_path = os.path.abspath(os.path.expanduser(root))
            if not os.path.exists(root_path):
                continue
            for dirpath, dirnames, filenames in os.walk(root_path, followlinks=False):
                while self.paused.is_set() and not self.stopped.is_set():
                    time.sleep(0.25)
                if self.stopped.is_set():
                    break
                dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
                for dname in dirnames:
                    full = os.path.join(dirpath, dname)
                    try:
                        st = os.lstat(full)
                        batch.append((full, dname, dirpath, "", 1, 0, st.st_mtime, ""))
                    except OSError:
                        continue
                for fname in filenames:
                    full = os.path.join(dirpath, fname)
                    try:
                        st = os.lstat(full)
                        _, ext = os.path.splitext(fname)
                        body = read_text_snippet(full, st.st_size) if self.index_content else ""
                        batch.append((full, fname, dirpath, ext.lstrip(".").lower(), 0, st.st_size, st.st_mtime, body))
                    except OSError:
                        continue
                if len(batch) >= 400:
                    with self._lock:
                        self.conn.executemany(
                            "INSERT OR REPLACE INTO entries(path, name, parent, ext, is_dir, size, mtime, content) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                            batch,
                        )
                        self.conn.commit()
                    batch.clear()

        with self._lock:
            if batch and not self.stopped.is_set():
                self.conn.executemany(
                    "INSERT OR REPLACE INTO entries(path, name, parent, ext, is_dir, size, mtime, content) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    batch,
                )
            self.conn.commit()
            total = self.conn.execute("SELECT COUNT(*) FROM entries;").fetchone()[0]
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        return total, elapsed_ms

    def search(
        self,
        query: str,
        limit: int = 150,
        root_filter: str | None = None,
        ext_filter: str | None = None,
        is_dir_filter: int | None = None,
        min_size: int | None = None,
        max_size: int | None = None,
        min_mtime: float | None = None,
        search_content: bool = True,
    ) -> tuple[list[dict], float]:
        t0 = time.perf_counter()
        q = query.strip()
        params: list = []
        where: list[str] = []
        is_glob = "*" in q or "?" in q
        use_fts = (not is_glob) and len(q) >= 3

        if is_glob:
            sql = "SELECT e.path, e.name, e.parent, e.ext, e.is_dir, e.size, e.mtime FROM entries e "
            where.append("lower(e.name) GLOB ?")
            params.append(q.lower())
        elif use_fts:
            escaped = q.replace('"', '""')
            col_prefix = "" if search_content else "{name path} : "
            where.append("entries_fts MATCH ?")
            params.append(f'{col_prefix}"{escaped}"')
            sql = (
                "SELECT e.path, e.name, e.parent, e.ext, e.is_dir, e.size, e.mtime "
                "FROM entries_fts f JOIN entries e ON e.id = f.rowid "
            )
        else:
            sql = "SELECT e.path, e.name, e.parent, e.ext, e.is_dir, e.size, e.mtime FROM entries e "
            if q:
                if search_content:
                    where.append("(e.name LIKE ? OR e.content LIKE ?)")
                    params.extend([f"%{q}%", f"%{q}%"])
                else:
                    where.append("e.name LIKE ?")
                    params.append(f"%{q}%")

        if root_filter:
            where.append("e.path LIKE ?")
            params.append(f"{root_filter.rstrip('/')}/%")
        if ext_filter:
            where.append("e.ext = ?")
            params.append(ext_filter.lower())
        if is_dir_filter is not None:
            where.append("e.is_dir = ?")
            params.append(is_dir_filter)
        if min_size is not None:
            where.append("e.size >= ?")
            params.append(min_size)
        if max_size is not None:
            where.append("e.size <= ?")
            params.append(max_size)
        if min_mtime is not None:
            where.append("e.mtime >= ?")
            params.append(min_mtime)

        if where:
            sql += "WHERE " + " AND ".join(where)
        sql += " ORDER BY e.is_dir DESC, length(e.name) ASC, e.mtime DESC LIMIT ?"
        params.append(limit)

        with self._lock:
            rows = self.conn.execute(sql, params).fetchall()
        results = [
            {
                "path": r[0],
                "name": r[1],
                "parent": r[2],
                "ext": r[3],
                "is_dir": bool(r[4]),
                "size": r[5],
                "mtime": r[6],
            }
            for r in rows
            if (not is_glob or fnmatch.fnmatch(r[1].lower(), q.lower()))
        ]
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        return results, elapsed_ms


def _send_daemon_signal(sig: int, label: str) -> int:
    if not PID_FILE.exists():
        print("Indexer daemon is not currently running.")
        return 1
    pid = int(PID_FILE.read_text(encoding="utf-8").strip())
    os.kill(pid, sig)
    print(f"Sent {label} to indexer PID {pid}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="${pkg} fast trigram search daemon")
    parser.add_argument("--rebuild", action="store_true", help="Rebuild trigram index")
    parser.add_argument("--query", type=str, help="Execute instant trigram or glob search (e.g. '*.txt')")
    parser.add_argument("--no-content", action="store_true", help="Skip indexing file contents")
    parser.add_argument("--root", action="append", default=[], help="Root directories to index")
    parser.add_argument("--watch", action="store_true", help="Keep index fresh periodically")
    parser.add_argument("--pause", action="store_true", help="Pause running background indexer (SIGUSR1)")
    parser.add_argument("--resume", action="store_true", help="Resume paused background indexer (SIGUSR2)")
    parser.add_argument("--stop", action="store_true", help="Stop running background indexer (SIGTERM)")
    parser.add_argument("--status", action="store_true", help="Show indexer state")
    args = parser.parse_args()

    if args.pause:
        return _send_daemon_signal(signal.SIGUSR1, "SIGUSR1 (pause)")
    if args.resume:
        return _send_daemon_signal(signal.SIGUSR2, "SIGUSR2 (resume)")
    if args.stop:
        return _send_daemon_signal(signal.SIGTERM, "SIGTERM (stop)")
    if args.status:
        state = STATE_FILE.read_text(encoding="utf-8").strip() if STATE_FILE.exists() else "stopped"
        print(f"Indexer state: {state}")
        return 0

    idx = TrigramIndex(index_content=not args.no_content)
    roots = args.root or [str(Path.home())]

    if args.rebuild:
        count, ms = idx.rebuild(roots)
        print(f"Indexed {count} entries in {ms:.2f} ms")
        return 0

    if args.query:
        results, ms = idx.search(args.query, search_content=not args.no_content)
        print(f"Found {len(results)} matches in {ms:.2f} ms")
        for item in results[:25]:
            kind = "DIR " if item["is_dir"] else "FILE"
            print(f"[{kind}] {item['path']}")
        return 0

    if args.watch:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        PID_FILE.write_text(str(os.getpid()), encoding="utf-8")
        signal.signal(signal.SIGUSR1, lambda *_: idx.pause())
        signal.signal(signal.SIGUSR2, lambda *_: idx.resume())
        signal.signal(signal.SIGTERM, lambda *_: idx.stop())
        while not idx.stopped.is_set():
            if not idx.paused.is_set():
                idx.rebuild(roots)
            for _ in range(120):
                if idx.stopped.is_set():
                    break
                time.sleep(1)
        PID_FILE.unlink(missing_ok=True)
        return 0

    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
`;
}

function buildMainBinaryPy(cfg: DebBuildConfig): string {
  const pkg = sanitizePackageName(cfg.packageName);
  const ver = sanitizeVersion(cfg.version);
  const appId = resolveAppId(pkg);
  return `#!/usr/bin/env python3
"""
${pkg} v${ver} — High-Efficiency GTK4 + Libadwaita File Manager (x86_64)
Features:
  - Non-blocking ThreadPoolExecutor directory loading (zero freeze on Show Hidden / System Files / large dirs)
  - Clean HeaderBar ("Velox-fileManager/kryptLock" + KryptLock icon), Toolbar Row, Places + Right-Clickable Folder Tree
  - 4-column file view (Name, Size, Permissions, Modified) with Multi-Select, Split View (F3) & Drag-and-Drop
  - Full Right-Click Context Menus on both Sidebar Tree Folders & File Panes + Properties & Permissions dialog
  - KryptLock Vault & App Bridge (~/.config/velox-files/kryptlock.json + OpenSSL fallback)
  - Nautilus Scripts (~/.local/share/nautilus/Scripts), Email To, Lazy Hover Preview & Light/Dark theme
  - Pausable/stoppable SQLite FTS5 trigram name + content search with glob (*.txt) support
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import difflib
import hashlib
import json
import mimetypes
import os
import re
import shutil
import signal
import stat
import subprocess
import sys
import threading
import traceback
import zipfile
from pathlib import Path

os.environ.pop("GTK_THEME", None)
import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, Gdk, GdkPixbuf, Gio, GLib, GObject, Gtk

LOG_PATH = Path.home() / ".cache" / "${pkg}" / "launch.log"
ICON_PATH = "/usr/share/${pkg}/icons/krypt.png"

sys.path.insert(0, "/usr/share/${pkg}")
from indexer import TrigramIndex  # noqa: E402


NAUTILUS_SCRIPTS_DIRS = [
    Path.home() / ".local" / "share" / "nautilus" / "Scripts",
    Path.home() / ".local" / "share" / "nautilus" / "scripts",
]

SHORTCUTS_PATH = Path.home() / ".config" / "velox-files" / "shortcuts.json"
KRYPTLOCK_CONFIG_PATH = Path.home() / ".config" / "velox-files" / "kryptlock.json"
SETTINGS_PATH = Path.home() / ".config" / "velox-files" / "settings.json"
KRYPTLOCK_DEFAULT_BIN = ${JSON.stringify(cfg.kryptLockCommand?.trim() || '/usr/bin/kryptlock')}

BULK_RENAME_HELP = (
    "1. Select files or folders in the file list (hold Ctrl to select multiple items).\\n"
    "2. Click Bulk Rename and choose a mode.\\n"
    "3. Find & Replace: enter text to find and its replacement. "
    "Numbering: leave the first box empty for the default numbering. "
    "Prefix / Suffix: enter text to add before or after each name.\\n"
    "4. Review the preview and click Apply Bulk Rename.\\n"
    "5. Use Undo Rename to restore the last batch during this session.\\n"
    "The Go button navigates to a folder; it does not rename files."
)

DEFAULT_GTK_ACCELS: list[tuple[str, str, str]] = [
    ("win.new-folder", "New Folder", "<Primary><Shift>n"),
    ("win.rename", "Rename Selected", "F2"),
    ("win.bulk-rename", "Bulk Rename", "<Shift>F2"),
    ("win.properties", "Properties & Permissions", "<Alt>Return"),
    ("win.trash", "Delete (Move to Trash)", "Delete"),
    ("win.copy", "Copy", "<Primary>c"),
    ("win.cut", "Cut", "<Primary>x"),
    ("win.paste", "Paste", "<Primary>v"),
    ("win.compare-files", "Compare Selected Files", "<Primary><Shift>c"),
    ("win.toggle-split", "Toggle Split View", "F3"),
    ("win.toggle-hidden", "Toggle Hidden Files", "<Primary>h"),
    ("win.toggle-system", "Toggle System Files", "<Primary><Shift>h"),
    ("win.kryptlock-vault", "KryptLock Vault & Bridge", "<Primary><Shift>k"),
    ("win.edit-shortcuts", "Keyboard Shortcut Manager", "<Primary>k"),
]

VELOX_CSS = """
window.velox-light {
  background-color: #F6F7F9;
  background-image: none;
  color: #0F172A;
}
window.velox-dark {
  background-color: #020617;
  background-image: none;
  color: #F1F5F9;
}
.velox-header {
  border-bottom: 1px solid alpha(currentColor, 0.12);
  background-image: none;
}
window.velox-light .velox-header {
  background-color: #FFFFFF;
  color: #0F172A;
  border-bottom: 1px solid #E2E8F0;
}
window.velox-dark .velox-header {
  background-color: #0F172A;
  color: #F8FAFC;
  border-bottom: 1px solid #1E293B;
}
.velox-brand {
  font-weight: 800;
  font-size: 16px;
}
button.velox-header-action,
menubutton.velox-header-action > button {
  border-radius: 7px;
  font-weight: 600;
  font-size: 13px;
  min-height: 28px;
  padding: 4px 10px;
}
window.velox-light button.velox-header-action,
window.velox-light menubutton.velox-header-action > button {
  background-color: #F8FAFC;
  background-image: none;
  color: #1E293B;
  border: 1px solid #CBD5E1;
}
window.velox-dark button.velox-header-action,
window.velox-dark menubutton.velox-header-action > button {
  background-color: #1E293B;
  background-image: none;
  color: #E2E8F0;
  border: 1px solid #334155;
}
window.velox-light button.velox-header-action:hover,
window.velox-light menubutton.velox-header-action > button:hover {
  background-color: #E2E8F0;
}
window.velox-dark button.velox-header-action:hover,
window.velox-dark menubutton.velox-header-action > button:hover {
  background-color: #334155;
}
.velox-toolbar {
  padding: 5px 10px;
  border-bottom: 1px solid alpha(currentColor, 0.10);
  background-image: none;
}
window.velox-light .velox-toolbar {
  background-color: #FFFFFF;
  color: #334155;
  border-bottom: 1px solid #E2E8F0;
}
window.velox-dark .velox-toolbar {
  background-color: #0F172A;
  color: #CBD5E1;
  border-bottom: 1px solid #1E293B;
}
.velox-toolbar togglebutton:checked {
  color: #C2410C;
  font-weight: 600;
}
.velox-sidebar {
  background-color: alpha(currentColor, 0.025);
  background-image: none;
  border-right: 1px solid alpha(currentColor, 0.10);
}
window.velox-light .velox-sidebar {
  background-color: #F8FAFC;
  color: #0F172A;
  border-right: 1px solid #E2E8F0;
}
window.velox-dark .velox-sidebar {
  background-color: #0F172A;
  color: #E2E8F0;
  border-right: 1px solid #1E293B;
}
window.velox-light columnview,
window.velox-light listview {
  background-color: #FFFFFF;
  color: #0F172A;
}
window.velox-light .velox-sidebar listview {
  background-color: #F8FAFC;
  color: #0F172A;
}
window.velox-dark columnview,
window.velox-dark listview {
  background-color: #0F172A;
  color: #E2E8F0;
}
window.velox-light columnview row:selected,
window.velox-light listview row:selected {
  background-color: alpha(#E95420, 0.14);
  color: #9A3412;
}
window.velox-dark columnview row:selected,
window.velox-dark listview row:selected {
  background-color: alpha(#E95420, 0.24);
  color: #FED7AA;
}
.velox-sidebar-section {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  opacity: 0.62;
  padding: 6px 10px 4px 10px;
}
.velox-path-entry {
  font-family: monospace;
  font-size: 12px;
}
.velox-mono {
  font-family: monospace;
  font-size: 12px;
  opacity: 0.80;
}
.velox-pane-active {
  border-top: 2px solid #E95420;
}
.velox-statusbar {
  padding: 4px 12px;
  border-top: 1px solid alpha(currentColor, 0.10);
  font-size: 12px;
  background-image: none;
}
window.velox-light .velox-statusbar {
  background-color: #F8FAFC;
  color: #475569;
  border-top: 1px solid #E2E8F0;
}
window.velox-dark .velox-statusbar {
  background-color: #0F172A;
  color: #94A3B8;
  border-top: 1px solid #1E293B;
}
window.velox-light entry,
window.velox-light textview {
  background-color: #FFFFFF;
  color: #0F172A;
  border: 1px solid #CBD5E1;
}
window.velox-dark entry,
window.velox-dark textview {
  background-color: #1E293B;
  color: #F8FAFC;
  border: 1px solid #334155;
}
.velox-dialog-title {
  font-weight: 700;
  font-size: 14px;
}
"""


def load_gtk_accels() -> dict[str, str]:
    accels = {act: default for act, _label, default in DEFAULT_GTK_ACCELS}
    if SHORTCUTS_PATH.is_file():
        try:
            raw = json.loads(SHORTCUTS_PATH.read_text(encoding="utf-8"))
            src = raw.get("gtkAccels", raw) if isinstance(raw, dict) else {}
            if isinstance(src, dict):
                for act in list(accels.keys()):
                    val = src.get(act)
                    if isinstance(val, str):
                        accels[act] = val
        except (OSError, json.JSONDecodeError):
            pass
    return accels


def save_gtk_accels(accels: dict[str, str]) -> None:
    try:
        SHORTCUTS_PATH.parent.mkdir(parents=True, exist_ok=True)
        payload = {"version": 1, "gtkAccels": accels}
        SHORTCUTS_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    except OSError:
        pass


def load_kryptlock_profile() -> dict[str, str]:
    profile = {
        "binaryPath": KRYPTLOCK_DEFAULT_BIN,
        "encryptTemplate": "{binary} encrypt --input {file} --output {output} --passphrase {passphrase}",
        "decryptTemplate": "{binary} decrypt --input {file} --output {output} --passphrase {passphrase}",
        "verifyTemplate": "{binary} verify {file}",
    }
    if KRYPTLOCK_CONFIG_PATH.is_file():
        try:
            raw = json.loads(KRYPTLOCK_CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for key in list(profile.keys()):
                    val = raw.get(key)
                    if isinstance(val, str) and val.strip():
                        profile[key] = val.strip()
        except (OSError, json.JSONDecodeError):
            pass
    return profile


def save_kryptlock_profile(profile: dict[str, str]) -> None:
    KRYPTLOCK_CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    KRYPTLOCK_CONFIG_PATH.write_text(json.dumps(profile, indent=2), encoding="utf-8")


def load_app_settings() -> dict[str, bool]:
    defaults = {
        "dark_mode": False,
        "show_hidden": False,
        "show_system": False,
        "split_mode": False,
    }
    if SETTINGS_PATH.is_file():
        try:
            raw = json.loads(SETTINGS_PATH.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for key in list(defaults.keys()):
                    val = raw.get(key)
                    if isinstance(val, bool):
                        defaults[key] = val
        except (OSError, json.JSONDecodeError):
            pass
    return defaults


def save_app_settings(settings: dict[str, bool]) -> None:
    try:
        SETTINGS_PATH.parent.mkdir(parents=True, exist_ok=True)
        SETTINGS_PATH.write_text(json.dumps(settings, indent=2), encoding="utf-8")
    except OSError:
        pass


SYSTEM_TOP_DIRS = {
    "bin",
    "boot",
    "dev",
    "etc",
    "lib",
    "lib64",
    "lost+found",
    "opt",
    "proc",
    "root",
    "run",
    "sbin",
    "snap",
    "sys",
    "tmp",
    "usr",
    "var",
}

VIRTUAL_KERNEL_ROOTS = ("/proc", "/sys", "/dev")


def read_dot_hidden(dir_path: str) -> set[str]:
    manifest = os.path.join(dir_path, ".hidden")
    if not os.path.isfile(manifest):
        return set()
    try:
        with open(manifest, "r", encoding="utf-8", errors="ignore") as fh:
            return {line.strip() for line in fh if line.strip()}
    except OSError:
        return set()


def is_hidden_entry(name: str, dot_hidden: set[str] | None = None) -> bool:
    if name.startswith(".") or name.endswith("~"):
        return True
    return bool(dot_hidden and name in dot_hidden)


def is_system_entry(parent_path: str, name: str, uid: int | None = None) -> bool:
    norm_parent = os.path.abspath(parent_path)
    if norm_parent == "/" and name in SYSTEM_TOP_DIRS:
        return True
    if norm_parent == "/" and uid == 0 and name not in {"home", "mnt", "media"}:
        return True
    return False


def format_size_human(size: int, is_dir: bool) -> str:
    if is_dir:
        return "—"
    if size < 1024:
        return f"{size} B"
    val = float(size)
    for unit in ("KB", "MB", "GB", "TB"):
        val /= 1024.0
        if val < 1024.0 or unit == "TB":
            return f"{val:.1f} {unit}"
    return f"{size} B"


class FileNode(GObject.Object):
    def __init__(
        self,
        path: str,
        is_dir: bool,
        size: int = 0,
        mtime: float = 0.0,
        mode_str: str = "---------",
        uid: int = -1,
        gid: int = -1,
    ) -> None:
        super().__init__()
        self.path = path
        self.name = os.path.basename(path) or path
        self.is_dir = is_dir
        self.size = size
        self.mtime = mtime
        self.mode_str = mode_str
        self.uid = uid
        self.gid = gid


def scan_dir_entries(
    path: str,
    show_hidden: bool = False,
    show_system: bool = False,
    dirs_only: bool = False,
    max_entries: int = 3500,
) -> list[FileNode]:
    nodes: list[FileNode] = []
    dot_hidden = read_dot_hidden(path)
    norm_path = os.path.abspath(path)
    cap = 450 if any(norm_path == k or norm_path.startswith(k + "/") for k in VIRTUAL_KERNEL_ROOTS) else max_entries
    try:
        with os.scandir(path) as it:
            count = 0
            for entry in it:
                if count >= cap:
                    break
                name = entry.name
                if not show_hidden and is_hidden_entry(name, dot_hidden):
                    continue
                try:
                    is_dir = entry.is_dir(follow_symlinks=False)
                except OSError:
                    continue
                if dirs_only and not is_dir:
                    continue
                if not show_system and is_system_entry(norm_path, name):
                    continue
                if dirs_only:
                    nodes.append(FileNode(entry.path, True, 0, 0.0, "rwxr-xr-x"))
                else:
                    try:
                        st = entry.stat(follow_symlinks=False)
                        if not show_system and is_system_entry(norm_path, name, st.st_uid):
                            continue
                        mode_txt = stat.filemode(st.st_mode)[1:]
                        nodes.append(
                            FileNode(
                                entry.path,
                                is_dir,
                                0 if is_dir else st.st_size,
                                st.st_mtime,
                                mode_txt,
                                st.st_uid,
                                st.st_gid,
                            )
                        )
                    except OSError:
                        nodes.append(FileNode(entry.path, is_dir))
                count += 1
    except OSError:
        pass
    nodes.sort(key=lambda n: (not n.is_dir, n.name.lower()))
    return nodes


def discover_nautilus_scripts() -> list[tuple[str, str]]:
    seen: dict[str, str] = {}
    for base in NAUTILUS_SCRIPTS_DIRS:
        if not base.is_dir():
            continue
        for root, _dirs, files in os.walk(base):
            for fname in sorted(files):
                full = os.path.join(root, fname)
                if os.path.isfile(full) and os.access(full, os.X_OK):
                    rel = os.path.relpath(full, base)
                    seen.setdefault(rel, full)
    return sorted(seen.items(), key=lambda kv: kv[0].lower())


def unique_dest_path(dest_dir: str, name: str) -> str:
    candidate = os.path.join(dest_dir, name)
    if not os.path.exists(candidate):
        return candidate
    stem, ext = os.path.splitext(name)
    idx = 1
    while True:
        cand = os.path.join(dest_dir, f"{stem} ({idx}){ext}")
        if not os.path.exists(cand):
            return cand
        idx += 1


def compute_sha256(path: str) -> str:
    h = hashlib.sha256()
    try:
        with open(path, "rb") as fh:
            while chunk := fh.read(65536):
                h.update(chunk)
        return h.hexdigest()
    except OSError:
        return "unavailable"


class VeloxWindow(Adw.ApplicationWindow):
    def __init__(self, app: Adw.Application, start_dir: str) -> None:
        super().__init__(application=app, title="Velox Files")

        # Window / taskbar icon from the installed krypt.png brand icon
        try:
            _icon = GdkPixbuf.Pixbuf.new_from_file(ICON_PATH)
            self.set_icon(_icon)
            Gtk.Window.set_default_icon(_icon)
        except Exception:
            pass

        target_w, target_h = 1080, 660
        display = Gdk.Display.get_default()
        if display:
            monitors = display.get_monitors()
            if monitors.get_n_items() > 0:
                geom = monitors.get_item(0).get_geometry()
                if geom.width > 0 and geom.height > 0:
                    target_w = min(1160, max(760, int(geom.width * 0.84)))
                    target_h = min(720, max(520, int(geom.height * 0.84)))
        self._initial_width = target_w
        self.set_default_size(target_w, target_h)
        self.set_size_request(720, 460)

        css = Gtk.CssProvider()
        css.load_from_data(VELOX_CSS.encode("utf-8"))
        if display:
            Gtk.StyleContext.add_provider_for_display(display, css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

        home_dir = str(Path.home())
        docs_dir = str(Path.home() / "Documents")
        self.pane_dirs = [os.path.abspath(start_dir), docs_dir if os.path.isdir(docs_dir) else home_dir]
        self.pane_histories: list[list[str]] = [[self.pane_dirs[0]], [self.pane_dirs[1]]]
        self.pane_hist_idx: list[int] = [0, 0]
        self.active_pane = 0
        self.sidebar_root_path = home_dir

        self.show_hidden = False
        self.show_system = False
        self.split_mode = False
        self.dark_mode = False
        _loaded = load_app_settings()
        self.show_hidden = _loaded["show_hidden"]
        self.show_system = _loaded["show_system"]
        self.split_mode = _loaded["split_mode"]
        self.dark_mode = _loaded["dark_mode"]
        self.clipboard_mode: str | None = None
        self.clipboard_paths: list[str] = []

        self.selected_node: FileNode | None = None
        self.context_targets: list[FileNode] = []
        self.context_is_tree = False
        self.bulk_rename_undo: list[tuple[str, str, int, int]] = []
        self.file_monitor: Gio.FileMonitor | None = None
        self.transfer_cancel = threading.Event()

        self.filter_gen = 0
        self.pane_nav_gen = [0, 0]
        self._suppress_sidebar_nav = False
        self._li_map: dict[object, object] = {}
        self._open_dialogs: list[Adw.Window] = []
        self._tree_pool = ThreadPoolExecutor(max_workers=2)
        self._pane_pool = ThreadPoolExecutor(max_workers=2)

        self.index_engine = TrigramIndex(index_content=${cfg.indexFileContent ? 'True' : 'False'})
        self.custom_accels = load_gtk_accels()
        self.kryptlock_profile = load_kryptlock_profile()

        self._build_actions()
        self._build_ui()
        self.hidden_chk.set_active(self.show_hidden)
        self.system_chk.set_active(self.show_system)
        self.split_btn.set_active(self.split_mode)
        self._apply_theme()
        self.connect("close-request", self._on_close_request)
        self._reload_sidebar_tree()
        self.navigate_to(self.pane_dirs[0], pane=0, push_history=False)
        self.navigate_to(self.pane_dirs[1], pane=1, push_history=False)
        threading.Thread(target=lambda: self.index_engine.rebuild([home_dir]), daemon=True).start()

    def _on_close_request(self, *_args) -> bool:
        self.transfer_cancel.set()
        self.index_engine.stop()
        save_app_settings(self._current_settings())
        for dlg in list(self._open_dialogs):
            try:
                dlg.close()
            except Exception:
                pass
        self._open_dialogs.clear()
        self._tree_pool.shutdown(wait=False, cancel_futures=True)
        self._pane_pool.shutdown(wait=False, cancel_futures=True)
        app = self.get_application()
        if app:
            GLib.idle_add(lambda: (app.quit(), False)[1])
        return False

    def _create_dialog(
        self,
        title: str,
        width: int,
        height: int,
        body: Gtk.Widget,
        modal: bool = False,
        on_close=None,
        handle_escape: bool = True,
    ) -> Adw.Window:
        win = Adw.Window(transient_for=self, modal=modal, title=title)
        win.set_default_size(width, height)
        win.add_css_class("velox-dark" if self.dark_mode else "velox-light")

        shell = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        hdr = Adw.HeaderBar()
        hdr.add_css_class("velox-header")
        hdr.set_show_end_title_buttons(True)
        title_lbl = Gtk.Label(label=title)
        title_lbl.add_css_class("velox-dialog-title")
        hdr.set_title_widget(title_lbl)
        hdr_close = Gtk.Button(label="Close", tooltip_text="Close this window.")
        hdr_close.connect("clicked", lambda *_: win.close())
        hdr.pack_start(hdr_close)
        shell.append(hdr)

        body.set_vexpand(True)
        shell.append(body)
        win.set_content(shell)

        if handle_escape:
            esc_ctrl = Gtk.EventControllerKey()
            esc_ctrl.connect(
                "key-pressed",
                lambda _c, keyval, _kc, _st: (win.close(), True)[1] if keyval == Gdk.KEY_Escape else False,
            )
            win.add_controller(esc_ctrl)

        self._open_dialogs.append(win)

        def _cleanup(*_a) -> bool:
            if win in self._open_dialogs:
                self._open_dialogs.remove(win)
            if on_close is not None:
                return bool(on_close(*_a))
            return False

        win.connect("close-request", _cleanup)
        return win

    def _schedule_async_children(self, store: Gio.ListStore, dir_path: str, dirs_only: bool, gen_snapshot: int) -> None:
        def worker() -> None:
            if gen_snapshot != self.filter_gen:
                return
            limit = (500 if dir_path == self.sidebar_root_path else 350) if dirs_only else 1200
            items = scan_dir_entries(
                dir_path,
                show_hidden=self.show_hidden,
                show_system=self.show_system,
                dirs_only=dirs_only,
                max_entries=limit,
            )

            def apply_items() -> bool:
                if gen_snapshot == self.filter_gen:
                    if dirs_only:
                        self._suppress_sidebar_nav = True
                        try:
                            existing = {store.get_item(i).path for i in range(store.get_n_items())}
                            for item in items:
                                if item.path in existing:
                                    continue
                                position = 0
                                while position < store.get_n_items() and store.get_item(position).name.lower() <= item.name.lower():
                                    position += 1
                                store.insert(position, item)
                                existing.add(item.path)
                        finally:
                            self._suppress_sidebar_nav = False
                    elif store.get_n_items() == 0 and items:
                        store.splice(0, 0, items)
                return False

            GLib.idle_add(apply_items)

        self._tree_pool.submit(worker)

    def _sidebar_child_factory(self, item: GObject.Object) -> Gio.ListModel | None:
        if isinstance(item, FileNode) and item.is_dir:
            norm = os.path.abspath(item.path)
            if any(norm == k or norm.startswith(k + "/") for k in VIRTUAL_KERNEL_ROOTS):
                return None
            store = Gio.ListStore.new(FileNode)
            self._schedule_async_children(store, item.path, dirs_only=True, gen_snapshot=self.filter_gen)
            return store
        return None

    def _pane_child_factory(self, item: GObject.Object) -> Gio.ListModel | None:
        if isinstance(item, FileNode) and item.is_dir:
            norm = os.path.abspath(item.path)
            if any(norm == k or norm.startswith(k + "/") for k in VIRTUAL_KERNEL_ROOTS):
                return None
            store = Gio.ListStore.new(FileNode)
            self._schedule_async_children(store, item.path, dirs_only=False, gen_snapshot=self.filter_gen)
            return store
        return None

    def _apply_shortcuts(self) -> None:
        app = self.get_application()
        if not app:
            return
        for act, _label, _default in DEFAULT_GTK_ACCELS:
            accel = self.custom_accels.get(act, "")
            app.set_accels_for_action(act, [accel] if accel else [])

    def _build_actions(self) -> None:
        action_specs = [
            ("open", self._on_open_selected),
            ("open-other-pane", self._on_open_in_other_pane),
            ("copy", lambda *_: self._yank("copy")),
            ("cut", lambda *_: self._yank("cut")),
            ("paste", self._on_paste),
            ("rename", self._on_rename),
            ("bulk-rename", self._on_bulk_rename),
            ("properties", self._on_properties),
            ("compare-files", self._on_compare_files),
            ("toggle-hidden", self._on_toggle_hidden_action),
            ("toggle-system", self._on_toggle_system_action),
            ("toggle-split", self._on_toggle_split_action),
            ("kryptlock-encrypt", self._on_kryptlock_encrypt),
            ("kryptlock-decrypt", self._on_kryptlock_decrypt),
            ("kryptlock-verify", self._on_kryptlock_verify),
            ("kryptlock-vault", self._on_kryptlock_vault),
            ("edit-shortcuts", self._on_edit_shortcuts),
            ("copy-other-pane", lambda *_: self._transfer_to_other_pane("copy")),
            ("move-other-pane", lambda *_: self._transfer_to_other_pane("cut")),
            ("new-folder", self._on_new_folder),
            ("email-to", self._on_email_to),
            ("trash", self._on_trash),
            ("copy-path", self._on_copy_path),
            ("open-scripts-dir", self._on_open_scripts_dir),
${
  cfg.includeArchiveActions
    ? `            ("compress-zip", self._on_compress_zip),
            ("extract-here", self._on_extract_here),`
    : ''
}
${cfg.includeTerminalAction ? `            ("open-terminal", self._on_open_terminal),` : ''}
        ]
        for name, cb in action_specs:
            act = Gio.SimpleAction.new(name, None)
            act.connect("activate", cb)
            self.add_action(act)

        run_script_act = Gio.SimpleAction.new("run-script", GLib.VariantType.new("s"))
        run_script_act.connect("activate", self._on_run_nautilus_script)
        self.add_action(run_script_act)

        open_place_act = Gio.SimpleAction.new("open-place", GLib.VariantType.new("s"))
        open_place_act.connect("activate", lambda _a, param: self._on_place_clicked(param.get_string()))
        self.add_action(open_place_act)
        self._apply_shortcuts()

    def _setup_simple_cell(self, _factory, list_item, xalign: float, margin_start: int, margin_end: int) -> None:
        lbl = Gtk.Label(xalign=xalign, margin_start=margin_start, margin_end=margin_end)
        lbl.add_css_class("velox-mono")
        lbl.set_hexpand(True)
        lbl.set_vexpand(True)
        lbl.set_has_tooltip(True)
        lbl.connect("query-tooltip", self._query_hover_tooltip)
        self._li_map[lbl] = list_item
        list_item.set_child(lbl)

    def _teardown_cell(self, _factory, list_item) -> None:
        child = list_item.get_child()
        if child is not None:
            self._li_map.pop(child, None)

    def _build_pane_column_view(self, pane_idx: int) -> tuple[Gtk.Box, Gtk.Entry, Gtk.MultiSelection, Gtk.ColumnView]:
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
        path_row = Gtk.Box(spacing=6, margin_start=8, margin_end=8, margin_top=6, margin_bottom=6)
        path_bar = Gtk.Entry()
        path_bar.add_css_class("velox-path-entry")
        path_bar.set_width_chars(16)
        path_bar.set_hexpand(True)
        path_bar.set_tooltip_text("Enter a folder path, then press Enter or click Go.")
        path_bar.connect("activate", lambda e, p=pane_idx: self.navigate_to(e.get_text(), pane=p))
        go_btn = Gtk.Button(label="Go", tooltip_text="Open the folder path entered in this pane. This does not rename files.")
        go_btn.connect("clicked", lambda _b, e=path_bar, p=pane_idx: self.navigate_to(e.get_text(), pane=p))
        path_row.append(path_bar)
        path_row.append(go_btn)
        box.append(path_row)

        scroll = Gtk.ScrolledWindow()
        scroll.set_vexpand(True)
        sel = Gtk.MultiSelection()
        col_view = Gtk.ColumnView.new(sel)
        col_view.set_show_column_separators(False)
        col_view.set_show_row_separators(True)
        col_view.connect("activate", lambda v, pos, p=pane_idx: self._on_row_activate(v, pos, p))

        # Column 1: Name (with TreeExpander)
        name_col = Gtk.ColumnViewColumn.new("Name")
        name_col.set_expand(True)
        name_col.set_resizable(True)
        name_factory = Gtk.SignalListItemFactory()
        name_factory.connect("setup", self._setup_pane_cell)
        name_factory.connect("bind", self._bind_pane_cell)
        name_factory.connect("unbind", self._unbind_pane_cell)
        name_factory.connect("teardown", self._teardown_cell)
        name_col.set_factory(name_factory)
        col_view.append_column(name_col)

        # Column 2: Size
        size_col = Gtk.ColumnViewColumn.new("Size")
        size_col.set_fixed_width(96)
        size_col.set_resizable(True)
        size_factory = Gtk.SignalListItemFactory()
        size_factory.connect("setup", lambda f, li: self._setup_simple_cell(f, li, 1.0, 0, 8))
        size_factory.connect("bind", self._bind_size_cell)
        size_factory.connect("teardown", self._teardown_cell)
        size_col.set_factory(size_factory)
        col_view.append_column(size_col)

        # Column 3: Permissions
        perm_col = Gtk.ColumnViewColumn.new("Permissions")
        perm_col.set_fixed_width(110)
        perm_col.set_resizable(True)
        perm_factory = Gtk.SignalListItemFactory()
        perm_factory.connect("setup", lambda f, li: self._setup_simple_cell(f, li, 0.0, 6, 0))
        perm_factory.connect("bind", self._bind_perm_cell)
        perm_factory.connect("teardown", self._teardown_cell)
        perm_col.set_factory(perm_factory)
        col_view.append_column(perm_col)

        # Column 4: Modified
        mod_col = Gtk.ColumnViewColumn.new("Modified")
        mod_col.set_fixed_width(148)
        mod_col.set_resizable(True)
        mod_factory = Gtk.SignalListItemFactory()
        mod_factory.connect("setup", lambda f, li: self._setup_simple_cell(f, li, 0.0, 6, 8))
        mod_factory.connect("bind", self._bind_mtime_cell)
        mod_factory.connect("teardown", self._teardown_cell)
        mod_col.set_factory(mod_factory)
        col_view.append_column(mod_col)

        lclick = Gtk.GestureClick.new()
        lclick.set_button(1)
        lclick.connect("pressed", lambda _g, _n, _x, _y, p=pane_idx: self._set_active_pane(p))
        col_view.add_controller(lclick)

        # Pick-based right-click handler across all 4 columns + empty pane area
        rclick = Gtk.GestureClick.new()
        rclick.set_button(3)
        rclick.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
        rclick.connect("pressed", lambda g, n, x, y, p=pane_idx: self._on_pane_right_click(g, n, x, y, p))
        col_view.add_controller(rclick)

        # Drag-and-Drop copy/move between panes
        if hasattr(Gdk, "FileList"):
            drop_target = Gtk.DropTarget.new(Gdk.FileList, Gdk.DragAction.COPY | Gdk.DragAction.MOVE)
            drop_target.connect("drop", lambda _dt, val, _x, _y, p=pane_idx: self._on_drop_files(val, p))
            col_view.add_controller(drop_target)

        scroll.set_child(col_view)
        box.append(scroll)
        return box, path_bar, sel, col_view

    def _build_ui(self) -> None:
        outer = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)

        # 1. Clean Top Header Bar (Matches Velox Files Web App Three-Zone Top Bar)
        header = Adw.HeaderBar()
        header.add_css_class("velox-header")

        brand_box = Gtk.Box(spacing=6)
        brand_lbl = Gtk.Label(label="Velox-fileManager/kryptLock")
        brand_lbl.add_css_class("velox-brand")
        brand_lbl.set_ellipsize(0)
        brand_lbl.set_single_line_mode(True)
        brand_box.append(brand_lbl)

        self.places_menu = Gio.Menu()
        self._refresh_places_menu()
        places_btn = Gtk.MenuButton()
        places_btn.set_label("Places")
        places_btn.set_menu_model(self.places_menu)
        places_btn.get_popover().connect("show", self._refresh_places_menu)
        places_btn.add_css_class("velox-header-action")
        places_btn.set_tooltip_text("Open common folders and local Nautilus bookmarks.")

        krypt_img = Gtk.Image.new_from_file("/usr/share/${pkg}/icons/krypt.png")
        krypt_img.set_pixel_size(20)
        krypt_header_btn = Gtk.Button()
        krypt_header_btn.set_child(krypt_img)
        krypt_header_btn.add_css_class("velox-header-action")
        krypt_header_btn.set_tooltip_text("Open KryptLock Vault & App Bridge (Ctrl+Shift+K)")
        krypt_header_btn.connect("clicked", self._on_kryptlock_vault)
        brand_box.append(krypt_header_btn)
        about_btn = Gtk.Button(label="About", tooltip_text="Show information about Velox Files.")
        about_btn.add_css_class("velox-header-action")
        about_btn.connect("clicked", self._on_about)
        brand_box.append(about_btn)
        header.pack_start(brand_box)

        places_btn.set_size_request(160, -1)
        places_btn.set_margin_start(8)
        header.pack_start(places_btn)

        self.search_entry = Gtk.SearchEntry(placeholder_text="Search *.txt, *.klock or filename...")
        self.search_entry.set_size_request(260, -1)
        self.search_entry.connect("search-changed", self._on_search_changed)
        header.set_title_widget(self.search_entry)

        self.theme_btn = Gtk.Button(label="Dark Mode", tooltip_text="Switch between light and dark colors.")
        self.theme_btn.add_css_class("velox-header-action")
        self.theme_btn.connect("clicked", self._on_toggle_theme)
        header.pack_end(self.theme_btn)

        self.stop_idx_btn = Gtk.Button(label="Stop Indexer", tooltip_text="Stop the search indexer.")
        self.stop_idx_btn.add_css_class("velox-header-action")
        self.stop_idx_btn.connect("clicked", self._on_stop_indexer)
        header.pack_end(self.stop_idx_btn)

        self.pause_idx_btn = Gtk.ToggleButton(label="Pause Indexer", tooltip_text="Pause or resume the search indexer.")
        self.pause_idx_btn.add_css_class("velox-header-action")
        self.pause_idx_btn.connect("toggled", self._on_toggle_pause_indexer)
        header.pack_end(self.pause_idx_btn)

        outer.append(header)

        # 2. Dedicated Toolbar Strip (Navigation + View/Security/Productivity Controls)
        toolbar_scroll = Gtk.ScrolledWindow()
        toolbar_scroll.set_policy(Gtk.PolicyType.AUTOMATIC, Gtk.PolicyType.NEVER)
        toolbar = Gtk.Box(spacing=6)
        toolbar.add_css_class("velox-toolbar")

        back_btn = Gtk.Button(icon_name="go-previous-symbolic", tooltip_text="Go back to the previous folder in this pane.")
        back_btn.connect("clicked", lambda *_: self._go_history(-1))
        fwd_btn = Gtk.Button(icon_name="go-next-symbolic", tooltip_text="Go forward to the next folder in this pane's history.")
        fwd_btn.connect("clicked", lambda *_: self._go_history(1))
        up_btn = Gtk.Button(icon_name="go-up-symbolic", tooltip_text="Open the parent of the current folder.")
        up_btn.connect("clicked", lambda *_: self._go_up())
        home_btn = Gtk.Button(icon_name="user-home-symbolic", tooltip_text="Open your home folder in the active pane.")
        home_btn.connect("clicked", lambda *_: self.navigate_to(str(Path.home()), pane=self.active_pane))
        refresh_btn = Gtk.Button(icon_name="view-refresh-symbolic", tooltip_text="Refresh the folder tree and file lists.")
        refresh_btn.connect("clicked", lambda *_: self._refresh_all())
        for b in (back_btn, fwd_btn, up_btn, home_btn, refresh_btn):
            toolbar.append(b)

        toolbar.append(Gtk.Separator(orientation=Gtk.Orientation.VERTICAL))

        self.hidden_chk = Gtk.CheckButton(label="Show Hidden (Ctrl+H)", tooltip_text="Show or hide dotfiles and backup files. Shortcut: Ctrl+H.")
        self.hidden_chk.connect("toggled", self._on_hidden_toggled)
        toolbar.append(self.hidden_chk)

        self.system_chk = Gtk.CheckButton(label="System Files", tooltip_text="Show or hide system folders such as /etc and /usr. Shortcut: Ctrl+Shift+H.")
        self.system_chk.connect("toggled", self._on_system_toggled)
        toolbar.append(self.system_chk)

        self.hover_preview_chk = Gtk.CheckButton(label="Hover Preview", tooltip_text="Show file details and image previews when hovering over file-list entries.")
        toolbar.append(self.hover_preview_chk)

        toolbar.append(Gtk.Separator(orientation=Gtk.Orientation.VERTICAL))

        self.split_btn = Gtk.ToggleButton(label="Split (F3)", tooltip_text="Show or hide the second file pane. Shortcut: F3.")
        self.split_btn.connect("toggled", self._on_split_toggled)
        toolbar.append(self.split_btn)

        bulk_btn = Gtk.Button(label="Bulk Rename", tooltip_text=BULK_RENAME_HELP)
        bulk_btn.connect("clicked", self._on_bulk_rename)
        toolbar.append(bulk_btn)

        self.bulk_undo_btn = Gtk.Button(label="Undo Rename", tooltip_text="Undo the last bulk rename in this session")
        self.bulk_undo_btn.set_sensitive(False)
        self.bulk_undo_btn.connect("clicked", self._on_undo_bulk_rename)
        toolbar.append(self.bulk_undo_btn)

        compare_btn = Gtk.Button(label="Compare", tooltip_text="Compare two selected files using SHA-256 and a text diff.")
        compare_btn.connect("clicked", self._on_compare_files)
        toolbar.append(compare_btn)

        krypt_btn = Gtk.Button(label="KryptLock", tooltip_text="Open the KryptLock app bridge to configure or launch KryptLock.")
        krypt_btn.connect("clicked", self._on_kryptlock_vault)
        toolbar.append(krypt_btn)

        self.shortcuts_btn = Gtk.Button(label="Shortcuts", tooltip_text="View and customize keyboard shortcuts.")
        self.shortcuts_btn.connect("clicked", self._on_edit_shortcuts)
        toolbar.append(self.shortcuts_btn)

        toolbar_scroll.set_child(toolbar)
        outer.append(toolbar_scroll)

        # 3. Main Split: Full-Height Folder Tree Sidebar | Dual File Panes
        main_paned = Gtk.Paned(orientation=Gtk.Orientation.HORIZONTAL)
        main_paned.set_position(235)
        main_paned.set_vexpand(True)

        sidebar_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=2)
        sidebar_box.add_css_class("velox-sidebar")

        tree_hdr_box = Gtk.Box(spacing=6)
        tree_hdr = Gtk.Label(label="FOLDERS", xalign=0.0)
        tree_hdr.add_css_class("velox-sidebar-section")
        tree_hdr.set_hexpand(True)
        self.root_toggle_btn = Gtk.Button(label="/", tooltip_text="Toggle Sidebar Tree Root (~ / Root)")
        self.root_toggle_btn.add_css_class("flat")
        self.root_toggle_btn.connect("clicked", self._on_toggle_sidebar_root)
        tree_hdr_box.append(tree_hdr)
        tree_hdr_box.append(self.root_toggle_btn)
        sidebar_box.append(tree_hdr_box)

        sidebar_scroll = Gtk.ScrolledWindow()
        sidebar_scroll.set_vexpand(True)
        self.sidebar_root_store = Gio.ListStore.new(FileNode)
        self.sidebar_tree_model = Gtk.TreeListModel.new(
            self.sidebar_root_store, False, False, self._sidebar_child_factory
        )
        self.sidebar_sel = Gtk.SingleSelection.new(self.sidebar_tree_model)
        self.sidebar_sel.set_autoselect(False)
        self.sidebar_sel.connect("selection-changed", self._on_sidebar_select)
        sidebar_factory = Gtk.SignalListItemFactory()
        sidebar_factory.connect("setup", self._setup_sidebar_cell)
        sidebar_factory.connect("bind", self._bind_sidebar_cell)
        sidebar_factory.connect("unbind", self._unbind_pane_cell)
        sidebar_factory.connect("teardown", self._teardown_cell)
        self.sidebar_list = Gtk.ListView.new(self.sidebar_sel, sidebar_factory)

        self.sidebar_popover = Gtk.PopoverMenu.new_from_model(self._build_context_menu_model(is_tree=True))
        self.sidebar_popover.set_parent(self.sidebar_list)
        self.sidebar_popover.set_has_arrow(False)

        sidebar_rclick = Gtk.GestureClick.new()
        sidebar_rclick.set_button(3)
        sidebar_rclick.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
        sidebar_rclick.connect("pressed", self._on_sidebar_right_click)
        self.sidebar_list.add_controller(sidebar_rclick)

        sidebar_scroll.set_child(self.sidebar_list)
        sidebar_box.append(sidebar_scroll)
        main_paned.set_start_child(sidebar_box)

        # Dual-Pane Split Container
        self.split_paned = Gtk.Paned(orientation=Gtk.Orientation.HORIZONTAL)
        self.split_paned.set_position(max(260, (self._initial_width - 245) // 2))
        self.left_box, self.left_path_entry, self.left_selection, self.left_view = self._build_pane_column_view(0)
        self.right_box, self.right_path_entry, self.right_selection, self.right_view = self._build_pane_column_view(1)
        self.right_box.set_visible(False)
        self.left_box.add_css_class("velox-pane-active")

        self.pane_boxes = [self.left_box, self.right_box]
        self.pane_entries = [self.left_path_entry, self.right_path_entry]
        self.pane_selections = [self.left_selection, self.right_selection]
        self.pane_views = [self.left_view, self.right_view]

        self.pane_popovers = []
        for view in self.pane_views:
            pop = Gtk.PopoverMenu.new_from_model(self._build_context_menu_model(is_tree=False))
            pop.set_parent(view)
            pop.set_has_arrow(False)
            self.pane_popovers.append(pop)

        self.split_paned.set_start_child(self.left_box)
        self.split_paned.set_end_child(self.right_box)
        main_paned.set_end_child(self.split_paned)
        outer.append(main_paned)

        # 4. Bottom Status + Async Transfer Progress Strip
        status_bar = Gtk.Box(spacing=10)
        status_bar.add_css_class("velox-statusbar")
        self.status_label = Gtk.Label(label="Ready · SQLite FTS5 Active · Multi-Select Enabled", xalign=0.0)
        self.status_label.set_hexpand(True)
        status_bar.append(self.status_label)

        self.transfer_box = Gtk.Box(spacing=8)
        self.transfer_box.set_visible(False)
        self.transfer_progress = Gtk.ProgressBar()
        self.transfer_progress.set_size_request(180, -1)
        self.transfer_cancel_btn = Gtk.Button(label="Cancel Transfer", tooltip_text="Cancel the current copy or move operation.")
        self.transfer_cancel_btn.connect("clicked", lambda *_: self.transfer_cancel.set())
        self.transfer_box.append(self.transfer_progress)
        self.transfer_box.append(self.transfer_cancel_btn)
        status_bar.append(self.transfer_box)

        outer.append(status_bar)
        self.set_content(outer)

    def _set_active_pane(self, pane: int) -> None:
        self.active_pane = pane
        for idx, box in enumerate(self.pane_boxes):
            if idx == pane and self.split_mode:
                box.add_css_class("velox-pane-active")
            else:
                box.remove_css_class("velox-pane-active")

    def _on_about(self, *_args) -> None:
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12, margin_top=16, margin_bottom=16, margin_start=16, margin_end=16)
        win = self._create_dialog("About Velox Files", 520, 200, box)
        box.append(Gtk.Label(label="Velox-fileManager/kryptLock", xalign=0.0, selectable=True))
        box.append(Gtk.Label(label="Created by: RPKirchin-creator", xalign=0.0, selectable=True))
        link = Gtk.LinkButton.new_with_label(
            "https://github.com/rpkirchin-creator/Velox-filemanager-kryptLock.git",
            "https://github.com/rpkirchin-creator/Velox-filemanager-kryptLock.git",
        )
        link.set_halign(Gtk.Align.START)
        link.set_tooltip_text("Open the Velox Files GitHub repository.")
        box.append(link)
        close = Gtk.Button(label="Close", tooltip_text="Close the About window.", halign=Gtk.Align.END)
        close.connect("clicked", lambda *_: win.close())
        box.append(close)
        win.present()

    def _refresh_places_menu(self, *_args) -> None:
        home = Path.home()
        self.places_menu.remove_all()
        paths = set()

        def add_place(label: str, path: str) -> None:
            path = os.path.abspath(path)
            if path in paths:
                return
            paths.add(path)
            item = Gio.MenuItem.new(label, None)
            item.set_action_and_target_value("win.open-place", GLib.Variant.new_string(path))
            self.places_menu.append_item(item)

        add_place("Home", str(home))
        for label, directory in (
            ("Desktop", GLib.UserDirectory.DIRECTORY_DESKTOP),
            ("Documents", GLib.UserDirectory.DIRECTORY_DOCUMENTS),
            ("Downloads", GLib.UserDirectory.DIRECTORY_DOWNLOAD),
            ("Music", GLib.UserDirectory.DIRECTORY_MUSIC),
            ("Pictures", GLib.UserDirectory.DIRECTORY_PICTURES),
            ("Videos", GLib.UserDirectory.DIRECTORY_VIDEOS),
        ):
            add_place(label, GLib.get_user_special_dir(directory) or str(home / label))
        add_place("Nautilus Scripts", str(NAUTILUS_SCRIPTS_DIRS[0]))
        add_place("Filesystem (/)", "/")
        add_place("Trash", str(home / ".local" / "share" / "Trash" / "files"))

        bookmarks = Path(GLib.get_user_config_dir()) / "gtk-3.0" / "bookmarks"
        try:
            lines = bookmarks.read_text(encoding="utf-8").splitlines()
        except FileNotFoundError:
            return
        except (OSError, UnicodeError) as exc:
            print(f"Unable to read Nautilus bookmarks: {exc}", file=sys.stderr)
            self.places_menu.append("Unable to read Nautilus bookmarks", None)
            return
        for line in lines:
            parts = line.strip().split(None, 1)
            if not parts:
                continue
            uri = parts[0]
            if not GLib.uri_parse_scheme(uri):
                self.places_menu.append("Invalid Nautilus bookmark", None)
                continue
            try:
                parsed = GLib.Uri.parse(uri, GLib.UriFlags.NONE)
            except GLib.Error:
                self.places_menu.append("Invalid Nautilus bookmark", None)
                continue
            file = Gio.File.new_for_uri(uri)
            label = parts[1] if len(parts) > 1 else file.get_basename() or uri
            path = file.get_path() if parsed.get_scheme().lower() == "file" and parsed.get_host() in ("", "localhost", None) else None
            if path is None:
                self.places_menu.append(f"{label} (remote location not supported)", None)
            else:
                add_place(label, path)

    def _on_place_clicked(self, dest: str) -> None:
        trash_files = str(Path.home() / ".local" / "share" / "Trash" / "files")
        if dest in (str(NAUTILUS_SCRIPTS_DIRS[0]), trash_files):
            try:
                Path(dest).mkdir(parents=True, exist_ok=True)
            except OSError as exc:
                self.status_label.set_text(f"Unable to open {dest}: {exc}")
                return
        if not os.path.isdir(dest):
            self.status_label.set_text(f"Folder is unavailable: {dest}")
            return
        if dest == "/":
            self.sidebar_root_path = "/"
            self.root_toggle_btn.set_label("~")
            if not self.system_chk.get_active():
                self.system_chk.set_active(True)
            else:
                self._reload_sidebar_tree()
        else:
            home = str(Path.home())
            root = home if os.path.commonpath([os.path.abspath(dest), home]) == home else "/"
            if self.sidebar_root_path != root:
                self.sidebar_root_path = root
                self.root_toggle_btn.set_label("/" if root == home else "~")
                self._reload_sidebar_tree()
        self.navigate_to(dest, pane=self.active_pane)
        self._select_sidebar_place(dest)

    def _select_sidebar_place(self, dest: str) -> None:
        root = os.path.abspath(self.sidebar_root_path)
        target = os.path.abspath(dest)
        if os.path.commonpath([root, target]) != root:
            return
        row = self.sidebar_tree_model.get_row(0)
        if not row:
            return
        self._suppress_sidebar_nav = True
        try:
            current = root
            relative = os.path.relpath(target, root)
            for name in ([] if relative == "." else relative.split(os.sep)):
                row.set_expanded(True)
                children = row.get_children()
                if children is None:
                    self.status_label.set_text(f"Unable to show {target} in the folder tree.")
                    return
                current = os.path.join(current, name)
                child = None
                for i in range(children.get_n_items()):
                    item = children.get_item(i)
                    if item.path == current:
                        child = item
                        break
                if child is None:
                    child = FileNode(current, True)
                    position = 0
                    while position < children.get_n_items() and children.get_item(position).name.lower() <= child.name.lower():
                        position += 1
                    children.insert(position, child)
                row = self.sidebar_tree_model.get_row(row.get_position() + 1)
                while row and row.get_item() is not child:
                    row = self.sidebar_tree_model.get_row(row.get_position() + 1)
                if not row:
                    self.status_label.set_text(f"Unable to show {target} in the folder tree.")
                    return
            position = row.get_position()
            self.sidebar_sel.set_selected(position)
            if hasattr(self.sidebar_list, "scroll_to"):
                self.sidebar_list.scroll_to(position, Gtk.ListScrollFlags.NONE, None)
        finally:
            self._suppress_sidebar_nav = False

    def _on_toggle_sidebar_root(self, btn: Gtk.Button) -> None:
        home_str = str(Path.home())
        if self.sidebar_root_path == home_str:
            self.sidebar_root_path = "/"
            btn.set_label("~")
            if not self.show_system:
                self.system_chk.set_active(True)
                return
        else:
            self.sidebar_root_path = home_str
            btn.set_label("/")
        self._reload_sidebar_tree()

    def _build_context_menu_model(self, is_tree: bool = False, empty_bg: bool = False) -> Gio.Menu:
        menu = Gio.Menu()
        if is_tree:
            menu.append("Open in Active Pane", "win.open")
            menu.append("Open in Second Pane", "win.open-other-pane")
            menu.append("New Folder Inside...", "win.new-folder")
            menu.append("Rename Folder...", "win.rename")
            menu.append("Cut", "win.cut")
            menu.append("Copy", "win.copy")
            menu.append("Paste Into Folder", "win.paste")
        elif empty_bg:
            menu.append("New Folder", "win.new-folder")
            menu.append("Paste Here", "win.paste")
        else:
            menu.append("Open", "win.open")
            menu.append("Cut", "win.cut")
            menu.append("Copy", "win.copy")
            menu.append("Paste", "win.paste")
            menu.append("Rename", "win.rename")
            menu.append("Bulk Rename (Shift+F2)", "win.bulk-rename")
            menu.append("Compare Selected Files", "win.compare-files")
            if self.split_mode:
                menu.append("Copy to Other Pane", "win.copy-other-pane")
                menu.append("Move to Other Pane", "win.move-other-pane")
            menu.append("New Folder", "win.new-folder")

        kryptlock_submenu = Gio.Menu()
        if not empty_bg:
            kryptlock_submenu.append("Encrypt with KryptLock (.klock)", "win.kryptlock-encrypt")
        if not is_tree and not empty_bg:
            kryptlock_submenu.append("Decrypt .klock File", "win.kryptlock-decrypt")
            kryptlock_submenu.append("Verify SHA-256 Digest", "win.kryptlock-verify")
        kryptlock_submenu.append("Configure KryptLock App Path...", "win.kryptlock-vault")
        menu.append_submenu("KryptLock", kryptlock_submenu)
${
  cfg.includeNautilusScripts
    ? `
        scripts_submenu = Gio.Menu()
        discovered = discover_nautilus_scripts()
        if discovered:
            for label, script_path in discovered:
                item = Gio.MenuItem.new(label, None)
                item.set_action_and_target_value("win.run-script", GLib.Variant.new_string(script_path))
                scripts_submenu.append_item(item)
        else:
            scripts_submenu.append("No executable scripts found", "win.open-scripts-dir")
        scripts_submenu.append("Open Scripts Folder", "win.open-scripts-dir")
        menu.append_submenu("Scripts", scripts_submenu)
`
    : ''
}
        if not empty_bg:
            menu.append("Email To...", "win.email-to")
${
  cfg.includeArchiveActions
    ? `            menu.append("Compress (.zip)", "win.compress-zip")
            menu.append("Extract Here", "win.extract-here")`
    : ''
}
${cfg.includeTerminalAction ? `        menu.append("Open in Terminal Here", "win.open-terminal")` : ''}
        menu.append("Copy Full Path", "win.copy-path")
        menu.append("Properties & Permissions...", "win.properties")
        menu.append("Show Hidden Files (Ctrl+H)", "win.toggle-hidden")
        menu.append("Show System Files (Ctrl+Shift+H)", "win.toggle-system")
        menu.append("Keyboard Shortcuts...", "win.edit-shortcuts")
        if not empty_bg:
            menu.append("Move to Trash", "win.trash")
        return menu

    def _selected_nodes(self, pane: int | None = None) -> list[FileNode]:
        if self.context_targets:
            return list(self.context_targets)
        p = self.active_pane if pane is None else pane
        sel = self.pane_selections[p]
        model = sel.get_model()
        if not model:
            return []
        bitset = sel.get_selection()
        nodes: list[FileNode] = []
        valid, it, pos = Gtk.BitsetIter.init_first(bitset)
        while valid:
            row = model.get_item(pos)
            if row:
                item = row.get_item() if hasattr(row, "get_item") else row
                if isinstance(item, FileNode):
                    nodes.append(item)
            valid, pos = it.next()
        if not nodes and self.selected_node:
            nodes.append(self.selected_node)
        return nodes

    def _current_target_node(self) -> FileNode | None:
        nodes = self._selected_nodes()
        return nodes[0] if nodes else self.selected_node

    def _apply_theme(self) -> None:
        mgr = Adw.StyleManager.get_default()
        if mgr:
            mgr.set_color_scheme(
                Adw.ColorScheme.FORCE_DARK if self.dark_mode else Adw.ColorScheme.FORCE_LIGHT
            )
        try:
            settings = Gtk.Settings.get_default()
            if settings is not None:
                settings.set_property("gtk-application-prefer-dark-theme", self.dark_mode)
        except Exception:
            pass
        for w in [self, *getattr(self, "_open_dialogs", [])]:
            if self.dark_mode:
                w.remove_css_class("velox-light")
                w.add_css_class("velox-dark")
            else:
                w.remove_css_class("velox-dark")
                w.add_css_class("velox-light")
        if hasattr(self, "theme_btn"):
            self.theme_btn.set_label("Light Mode" if self.dark_mode else "Dark Mode")

    def _current_settings(self) -> dict[str, bool]:
        return {
            "dark_mode": self.dark_mode,
            "show_hidden": self.show_hidden,
            "show_system": self.show_system,
            "split_mode": self.split_mode,
        }

    def _on_toggle_theme(self, _btn) -> None:
        self.dark_mode = not self.dark_mode
        self._apply_theme()
        save_app_settings(self._current_settings())

    def _reload_sidebar_tree(self) -> None:
        root_path = self.sidebar_root_path
        self._suppress_sidebar_nav = True
        new_store = Gio.ListStore.new(FileNode)
        self.sidebar_root_store = new_store
        self.sidebar_tree_model = Gtk.TreeListModel.new(
            new_store, False, False, self._sidebar_child_factory
        )
        self.sidebar_sel.set_model(self.sidebar_tree_model)
        new_store.append(FileNode(root_path, True))
        root_row = self.sidebar_tree_model.get_row(0)
        if root_row:
            root_row.set_expanded(True)
        self._suppress_sidebar_nav = False

    def _refresh_all(self) -> None:
        self.filter_gen += 1
        self._reload_sidebar_tree()
        self.navigate_to(self.pane_dirs[0], pane=0, push_history=False)
        if self.split_mode:
            self.navigate_to(self.pane_dirs[1], pane=1, push_history=False)

    def _on_toggle_hidden_action(self, *_args) -> None:
        self.hidden_chk.set_active(not self.hidden_chk.get_active())

    def _on_hidden_toggled(self, btn: Gtk.CheckButton) -> None:
        self.show_hidden = btn.get_active()
        self._refresh_all()
        self.status_label.set_text("Showing hidden files (Ctrl+H)" if self.show_hidden else "Hiding dotfiles & ~ backups")
        save_app_settings(self._current_settings())

    def _on_toggle_system_action(self, *_args) -> None:
        self.system_chk.set_active(not self.system_chk.get_active())

    def _on_system_toggled(self, btn: Gtk.CheckButton) -> None:
        self.show_system = btn.get_active()
        self._refresh_all()
        self.status_label.set_text("Showing OS system files (/etc, /usr, /var, /boot, /proc)" if self.show_system else "Hiding OS system directories")
        save_app_settings(self._current_settings())

    def _on_toggle_split_action(self, *_args) -> None:
        self.split_btn.set_active(not self.split_btn.get_active())

    def _on_split_toggled(self, btn: Gtk.ToggleButton) -> None:
        self.split_mode = btn.get_active()
        self.right_box.set_visible(self.split_mode)
        save_app_settings(self._current_settings())
        if not self.split_mode:
            self._set_active_pane(0)
        else:
            w = self.get_width() or self._initial_width
            self.split_paned.set_position(max(240, (w - 245) // 2))
            self._set_active_pane(self.active_pane)
            self.navigate_to(self.pane_dirs[1], pane=1, push_history=False)
        self.status_label.set_text("Dual-Pane Split View enabled (F3)" if self.split_mode else "Single-Pane View")

    def _on_toggle_pause_indexer(self, btn: Gtk.ToggleButton) -> None:
        if btn.get_active():
            self.index_engine.pause()
            btn.set_label("Resume Indexer")
            self.status_label.set_text("SQLite FTS5 Indexer Paused")
        else:
            self.index_engine.resume()
            btn.set_label("Pause Indexer")
            self.status_label.set_text("SQLite FTS5 Indexer Active")

    def _on_stop_indexer(self, _btn) -> None:
        self.index_engine.stop()
        self.status_label.set_text("SQLite FTS5 Indexer Stopped")

    def _on_email_to(self, *_args) -> None:
        nodes = self._selected_nodes()
        self.context_targets = []
        if not nodes:
            return
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, margin_top=16, margin_bottom=16, margin_start=16, margin_end=16)
        box.append(Gtk.Label(label=f"Attach {len(nodes)} item(s) via xdg-email:", xalign=0.0))
        entry = Gtk.Entry(placeholder_text="recipient@example.com")
        box.append(entry)
        win = self._create_dialog(f"Email {len(nodes)} item(s)", 440, 215, box)
        footer = Gtk.Box(spacing=8)
        cancel_btn = Gtk.Button(label="Cancel", tooltip_text="Close without composing an email.")
        cancel_btn.connect("clicked", lambda *_: win.close())
        send_btn = Gtk.Button(label="Compose Email", tooltip_text="Open your email application with the selected items attached.")

        def do_send(*_w) -> None:
            cmd = ["xdg-email"]
            for n in nodes:
                cmd.extend(["--attach", n.path])
            if entry.get_text().strip():
                cmd.append(entry.get_text().strip())
            subprocess.Popen(cmd)
            win.close()

        entry.connect("activate", do_send)
        send_btn.connect("clicked", do_send)
        footer.append(cancel_btn)
        footer.append(send_btn)
        box.append(footer)
        win.present()

    def _query_hover_tooltip(self, widget, _x: int, _y: int, _keyboard_mode: bool, tooltip) -> bool:
        if not self.hover_preview_chk.get_active():
            return False
        li = self._li_map.get(widget)
        row = li.get_item() if li else None
        node = row.get_item() if row else None
        if not isinstance(node, FileNode):
            return False
        if node.is_dir:
            tooltip.set_text(f"Folder: {node.path}\\nPermissions: {node.mode_str}")
            return True
        mime_type, _encoding = mimetypes.guess_type(node.path)
        if mime_type and mime_type.startswith("image/"):
            try:
                pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(node.path, 256, 256, True)
                tooltip.set_icon(Gdk.Texture.new_for_pixbuf(pixbuf))
                tooltip.set_text(node.name)
            except GLib.Error as exc:
                tooltip.set_text(f"Unable to preview image: {node.name}\\n{exc.message}")
            return True
        if node.size > 262144:
            tooltip.set_text(f"{node.name} ({format_size_human(node.size, False)}) · {node.mode_str}")
            return True
        try:
            with open(node.path, "rb") as fh:
                raw = fh.read(512)
            if b"\\x00" in raw:
                tooltip.set_text(f"Binary file: {node.name} ({format_size_human(node.size, False)})")
            else:
                preview = raw.decode("utf-8", errors="ignore").strip()
                tooltip.set_text(preview[:420] or f"{node.name} ({format_size_human(node.size, False)})")
            return True
        except OSError:
            return False

    def _setup_sidebar_cell(self, _factory, list_item) -> None:
        expander = Gtk.TreeExpander()
        expander.set_hexpand(True)
        box = Gtk.Box(spacing=8)
        box.set_hexpand(True)
        icon = Gtk.Image()
        label = Gtk.Label(xalign=0.0)
        label.set_ellipsize(3)
        label.set_hexpand(True)
        box.append(icon)
        box.append(label)
        expander.set_child(box)
        self._li_map[expander] = list_item
        list_item.set_child(expander)

    def _bind_sidebar_cell(self, _factory, list_item) -> None:
        row = list_item.get_item()
        expander = list_item.get_child()
        expander.set_list_row(row)
        node = row.get_item() if row else None
        if not isinstance(node, FileNode):
            return
        box = expander.get_child()
        icon = box.get_first_child()
        label = icon.get_next_sibling()
        icon.set_from_icon_name("folder-symbolic")
        label.set_text(node.name)

    def _setup_pane_cell(self, _factory, list_item) -> None:
        expander = Gtk.TreeExpander()
        expander.set_hexpand(True)
        box = Gtk.Box(spacing=8)
        box.set_hexpand(True)
        icon = Gtk.Image()
        label = Gtk.Label(xalign=0.0)
        label.set_ellipsize(3)
        label.set_hexpand(True)
        box.append(icon)
        box.append(label)
        expander.set_child(box)
        expander.set_has_tooltip(True)
        expander.connect("query-tooltip", self._query_hover_tooltip)
        self._li_map[expander] = list_item
        list_item.set_child(expander)

    def _bind_pane_cell(self, _factory, list_item) -> None:
        row = list_item.get_item()
        expander = list_item.get_child()
        expander.set_list_row(row)
        node = row.get_item() if row else None
        if not isinstance(node, FileNode):
            return
        box = expander.get_child()
        icon = box.get_first_child()
        label = icon.get_next_sibling()
        if node.is_dir:
            icon.set_from_icon_name("folder-symbolic")
        elif node.name.endswith(".klock"):
            icon.set_from_icon_name("channel-secure-symbolic")
        else:
            icon.set_from_icon_name("text-x-generic-symbolic")
        label.set_text(node.name)

    def _unbind_pane_cell(self, _factory, list_item) -> None:
        expander = list_item.get_child()
        if expander:
            expander.set_list_row(None)

    def _bind_size_cell(self, _factory, list_item) -> None:
        row = list_item.get_item()
        node = row.get_item() if row else None
        lbl = list_item.get_child()
        lbl.set_text(format_size_human(node.size, node.is_dir) if isinstance(node, FileNode) else "")

    def _bind_perm_cell(self, _factory, list_item) -> None:
        row = list_item.get_item()
        node = row.get_item() if row else None
        lbl = list_item.get_child()
        lbl.set_text(node.mode_str if isinstance(node, FileNode) else "")

    def _bind_mtime_cell(self, _factory, list_item) -> None:
        row = list_item.get_item()
        node = row.get_item() if row else None
        lbl = list_item.get_child()
        if isinstance(node, FileNode) and node.mtime > 0:
            lbl.set_text(datetime.fromtimestamp(node.mtime).strftime("%Y-%m-%d %H:%M"))
        else:
            lbl.set_text("—")

    def _go_history(self, delta: int) -> None:
        p = self.active_pane
        hist = self.pane_histories[p]
        new_idx = self.pane_hist_idx[p] + delta
        if 0 <= new_idx < len(hist):
            self.pane_hist_idx[p] = new_idx
            self.navigate_to(hist[new_idx], pane=p, push_history=False)

    def _go_up(self) -> None:
        p = self.active_pane
        parent = os.path.dirname(self.pane_dirs[p].rstrip("/")) or "/"
        if parent != self.pane_dirs[p]:
            self.navigate_to(parent, pane=p)

    def navigate_to(self, path: str, pane: int | None = None, push_history: bool = True) -> None:
        p = self.active_pane if pane is None else pane
        target = os.path.abspath(os.path.expanduser(path))
        if not os.path.isdir(target):
            return
        self.pane_dirs[p] = target
        self.pane_entries[p].set_text(target)

        if push_history:
            hist = self.pane_histories[p]
            idx = self.pane_hist_idx[p]
            if not hist or hist[idx] != target:
                self.pane_histories[p] = hist[: idx + 1] + [target]
                self.pane_hist_idx[p] = len(self.pane_histories[p]) - 1

        if p == self.active_pane:
            self._watch_directory(target)

        self.pane_nav_gen[p] += 1
        nav_gen = self.pane_nav_gen[p]
        fgen = self.filter_gen
        store = Gio.ListStore.new(FileNode)
        tree_model = Gtk.TreeListModel.new(store, False, False, self._pane_child_factory)
        self.pane_selections[p].set_model(tree_model)
        self.status_label.set_text(f"Loading {target}...")

        def worker() -> None:
            items = scan_dir_entries(
                target,
                show_hidden=self.show_hidden,
                show_system=self.show_system,
                dirs_only=False,
                max_entries=3500,
            )

            def apply_items() -> bool:
                if nav_gen != self.pane_nav_gen[p] or fgen != self.filter_gen:
                    return False
                if items:
                    store.splice(0, 0, items)
                self.status_label.set_text(f"Pane {p + 1}: {target} · {len(items)} items")
                return False

            GLib.idle_add(apply_items)

        self._pane_pool.submit(worker)

    def _watch_directory(self, path: str) -> None:
        if self.file_monitor:
            self.file_monitor.cancel()
        gfile = Gio.File.new_for_path(path)
        self.file_monitor = gfile.monitor_directory(Gio.FileMonitorFlags.NONE, None)
        self.file_monitor.connect("changed", self._on_fs_changed)

    def _on_fs_changed(self, _mon, gfile, _other, event_type) -> None:
        if self.index_engine.paused.is_set() or self.index_engine.stopped.is_set():
            return
        changed_path = gfile.get_path()
        if not changed_path:
            return
        if event_type in (Gio.FileMonitorEvent.CREATED, Gio.FileMonitorEvent.CHANGED, Gio.FileMonitorEvent.ATTRIBUTE_CHANGED):
            threading.Thread(target=self.index_engine.upsert_path, args=(changed_path,), daemon=True).start()
        elif event_type == Gio.FileMonitorEvent.DELETED:
            threading.Thread(target=self.index_engine.remove_path, args=(changed_path,), daemon=True).start()

    def _on_sidebar_select(self, sel, _pos, _n) -> None:
        if self._suppress_sidebar_nav:
            return
        row = sel.get_selected_item()
        if row:
            node = row.get_item()
            if isinstance(node, FileNode) and node.is_dir:
                self.navigate_to(node.path, pane=self.active_pane)

    def _pick_list_item(self, view: Gtk.Widget, x: float, y: float):
        w = view.pick(x, y, Gtk.PickFlags.DEFAULT)
        while w is not None and w != view:
            li = self._li_map.get(w)
            if li is not None:
                return li
            w = w.get_parent()
        return None

    def _on_sidebar_right_click(self, gesture, _n, x: float, y: float) -> None:
        li = self._pick_list_item(self.sidebar_list, x, y)
        if not li:
            return
        row = li.get_item()
        node = row.get_item() if row else None
        if not isinstance(node, FileNode):
            return
        self.selected_node = node
        self.context_targets = [node]
        self.context_is_tree = True
        self.sidebar_popover.set_menu_model(self._build_context_menu_model(is_tree=True))
        rect = Gdk.Rectangle()
        rect.x, rect.y, rect.width, rect.height = int(x), int(y), 1, 1
        self.sidebar_popover.set_pointing_to(rect)
        self.sidebar_popover.popup()
        gesture.set_state(Gtk.EventSequenceState.CLAIMED)

    def _on_pane_right_click(self, gesture, _n, x: float, y: float, pane: int) -> None:
        self._set_active_pane(pane)
        col_view = self.pane_views[pane]
        li = self._pick_list_item(col_view, x, y)
        pop = self.pane_popovers[pane]
        if li is not None:
            row = li.get_item()
            node = row.get_item() if row else None
            pos = li.get_position()
            sel = self.pane_selections[pane]
            if isinstance(node, FileNode) and pos != Gtk.INVALID_LIST_POSITION:
                if not sel.is_selected(pos):
                    sel.select_item(pos, True)
                self.selected_node = node
            self.context_targets = []
            self.context_is_tree = False
            pop.set_menu_model(self._build_context_menu_model(is_tree=False, empty_bg=False))
        else:
            if y <= 32:
                return
            self.context_targets = []
            self.context_is_tree = False
            self.selected_node = None
            self.pane_selections[pane].unselect_all()
            pop.set_menu_model(self._build_context_menu_model(is_tree=False, empty_bg=True))
        rect = Gdk.Rectangle()
        rect.x, rect.y, rect.width, rect.height = int(x), int(y), 1, 1
        pop.set_pointing_to(rect)
        pop.popup()
        gesture.set_state(Gtk.EventSequenceState.CLAIMED)

    def _on_row_activate(self, _view, pos: int, pane: int) -> None:
        self._set_active_pane(pane)
        row = self.pane_selections[pane].get_model().get_item(pos)
        if row:
            node = row.get_item()
            if node.is_dir:
                self.navigate_to(node.path, pane=pane)
            else:
                subprocess.Popen(["xdg-open", node.path])

    def _on_drop_files(self, value, target_pane: int) -> bool:
        if isinstance(value, Gdk.FileList):
            paths = [gf.get_path() for gf in value.get_files() if gf.get_path()]
            if paths:
                self._start_async_transfer(paths, self.pane_dirs[target_pane], "copy")
                return True
        return False

    def _on_run_nautilus_script(self, _action, param: GLib.Variant) -> None:
        script_path = param.get_string()
        nodes = self._selected_nodes()
        selected_paths = [n.path for n in nodes]
        cwd = nodes[0].path if (self.context_is_tree and nodes and nodes[0].is_dir) else self.pane_dirs[self.active_pane]
        env = os.environ.copy()
        env["NAUTILUS_SCRIPT_SELECTED_FILE_PATHS"] = "\\n".join(selected_paths)
        env["NAUTILUS_SCRIPT_SELECTED_URIS"] = "\\n".join(Path(p).as_uri() for p in selected_paths)
        env["NAUTILUS_SCRIPT_CURRENT_URI"] = Path(cwd).as_uri()
        env["NAUTILUS_SCRIPT_WINDOW_GEOMETRY"] = f"{self.get_width()}x{self.get_height()}+0+0"
        self.context_targets = []
        subprocess.Popen([script_path, *selected_paths], cwd=cwd, env=env)
        self.status_label.set_text(f"Executed {os.path.basename(script_path)} on {len(selected_paths)} item(s)")

    def _on_open_scripts_dir(self, *_args) -> None:
        target = NAUTILUS_SCRIPTS_DIRS[0]
        target.mkdir(parents=True, exist_ok=True)
        self.navigate_to(str(target), pane=self.active_pane)

    def _on_search_changed(self, entry: Gtk.SearchEntry) -> None:
        q = entry.get_text().strip()
        if not q:
            self.navigate_to(self.pane_dirs[self.active_pane], pane=self.active_pane, push_history=False)
            return
        results, ms = self.index_engine.search(q, limit=150)
        store = Gio.ListStore.new(FileNode)
        visible_count = 0
        for item in results:
            name = item["name"]
            parent = os.path.dirname(item["path"])
            if not self.show_hidden and is_hidden_entry(name):
                continue
            if not self.show_system and is_system_entry(parent, name):
                continue
            store.append(FileNode(item["path"], item["is_dir"], item["size"], item["mtime"]))
            visible_count += 1
        tree_model = Gtk.TreeListModel.new(store, False, False, self._pane_child_factory)
        self.pane_selections[self.active_pane].set_model(tree_model)
        self.status_label.set_text(f"{visible_count} matches in {ms:.2f} ms")

    def _on_open_selected(self, *_args) -> None:
        node = self._current_target_node()
        self.context_targets = []
        if not node:
            return
        if node.is_dir:
            self.navigate_to(node.path, pane=self.active_pane)
        else:
            subprocess.Popen(["xdg-open", node.path])

    def _on_open_in_other_pane(self, *_args) -> None:
        node = self._current_target_node()
        self.context_targets = []
        if not node or not node.is_dir:
            return
        if not self.split_mode:
            self.split_btn.set_active(True)
        other_pane = 1 - self.active_pane
        self.navigate_to(node.path, pane=other_pane)

    def _yank(self, mode: str) -> None:
        nodes = self._selected_nodes()
        self.context_targets = []
        if nodes:
            self.clipboard_mode = mode
            self.clipboard_paths = [n.path for n in nodes]
            self.status_label.set_text(f"{mode.capitalize()}: {len(nodes)} item(s)")

    def _on_paste(self, *_args) -> None:
        if not self.clipboard_paths:
            return
        node = self._current_target_node()
        dest = node.path if (self.context_is_tree and node and node.is_dir) else self.pane_dirs[self.active_pane]
        self.context_targets = []
        self._start_async_transfer(list(self.clipboard_paths), dest, self.clipboard_mode or "copy")
        if self.clipboard_mode == "cut":
            self.clipboard_paths.clear()

    def _transfer_to_other_pane(self, mode: str) -> None:
        if not self.split_mode:
            return
        nodes = self._selected_nodes(self.active_pane)
        self.context_targets = []
        if not nodes:
            return
        other_pane = 1 - self.active_pane
        self._start_async_transfer([n.path for n in nodes], self.pane_dirs[other_pane], mode)

    def _prompt_conflict_sync(self, src_path: str, dest_path: str) -> tuple[str, bool]:
        event = threading.Event()
        result: dict[str, object] = {"policy": "skip", "apply_all": False}

        def show_dialog() -> bool:
            box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, margin_top=16, margin_bottom=16, margin_start=16, margin_end=16)
            box.append(Gtk.Label(label=f"Target already exists:\\n{dest_path}", xalign=0.0, wrap=True))
            chk = Gtk.CheckButton(label="Apply to all remaining conflicts", tooltip_text="Use the chosen action for subsequent conflicts in this transfer.")
            box.append(chk)
            win = self._create_dialog(
                f"Conflict: {os.path.basename(dest_path)}",
                500,
                250,
                box,
                modal=True,
                on_close=lambda *_: event.set() or False,
            )
            btns = Gtk.Box(spacing=8)

            def finish_choice(resp: str) -> None:
                result["policy"] = resp
                result["apply_all"] = chk.get_active()
                win.close()
                event.set()

            for resp, label in [("cancel", "Cancel"), ("skip", "Skip"), ("keep", "Keep Both"), ("overwrite", "Overwrite")]:
                b = Gtk.Button(label=label)
                b.set_tooltip_text({
                    "cancel": "Cancel the remaining transfer.",
                    "skip": "Leave the existing item unchanged and skip this item.",
                    "keep": "Keep both items by giving the incoming item a different name.",
                    "overwrite": "Replace the existing item with the incoming item.",
                }[resp])
                if resp == "overwrite":
                    b.add_css_class("destructive-action")
                b.connect("clicked", lambda _b, r=resp: finish_choice(r))
                btns.append(b)
            box.append(btns)
            win.present()
            return False

        GLib.idle_add(show_dialog)
        event.wait()
        return str(result["policy"]), bool(result["apply_all"])

    def _start_async_transfer(self, sources: list[str], dest_dir: str, mode: str) -> None:
        self.transfer_cancel.clear()
        self.transfer_box.set_visible(True)
        self.transfer_progress.set_fraction(0.0)

        def worker() -> None:
            total = max(1, len(sources))
            apply_all_policy: str | None = None
            completed = 0

            for idx, src in enumerate(sources):
                if self.transfer_cancel.is_set() or not os.path.exists(src):
                    break
                name = os.path.basename(src)
                dest_path = os.path.join(dest_dir, name)
                policy = apply_all_policy or "keep"

                if os.path.exists(dest_path) and os.path.abspath(src) != os.path.abspath(dest_path):
                    if not apply_all_policy:
                        policy, apply_all = self._prompt_conflict_sync(src, dest_path)
                        if policy == "cancel":
                            self.transfer_cancel.set()
                            break
                        if apply_all:
                            apply_all_policy = policy

                if os.path.exists(dest_path):
                    if policy == "skip":
                        completed += 1
                        continue
                    elif policy == "overwrite":
                        if os.path.isdir(dest_path):
                            shutil.rmtree(dest_path, ignore_errors=True)
                        else:
                            os.remove(dest_path)
                    else:
                        dest_path = unique_dest_path(dest_dir, name)

                GLib.idle_add(
                    lambda n=name, f=(idx / total): (
                        self.status_label.set_text(f"{mode.capitalize()}ing {n}..."),
                        self.transfer_progress.set_fraction(f),
                    )
                    and False
                )

                if mode == "cut":
                    shutil.move(src, dest_path)
                elif os.path.isdir(src):
                    shutil.copytree(src, dest_path, dirs_exist_ok=True)
                else:
                    with open(src, "rb") as rf, open(dest_path, "wb") as wf:
                        while not self.transfer_cancel.is_set():
                            buf = rf.read(65536)
                            if not buf:
                                break
                            wf.write(buf)
                    shutil.copystat(src, dest_path, follow_symlinks=False)
                completed += 1

            def finish() -> bool:
                self.transfer_box.set_visible(False)
                self._refresh_all()
                self.status_label.set_text(
                    "Transfer cancelled" if self.transfer_cancel.is_set() else f"Completed {completed} item(s)"
                )
                return False

            GLib.idle_add(finish)

        threading.Thread(target=worker, daemon=True).start()

    def _on_bulk_rename(self, *_args) -> None:
        nodes = self._selected_nodes()
        self.context_targets = []
        if not nodes:
            self.status_label.set_text("Select files to Bulk Rename")
            return
        root = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, margin_top=14, margin_bottom=14, margin_start=16, margin_end=16)
        win = self._create_dialog(f"Bulk Rename ({len(nodes)} items)", 640, 500, root)

        mode_combo = Gtk.DropDown.new_from_strings(["Find & Replace", "Numbering ({name}_{n})", "Prefix / Suffix"])
        find_entry = Gtk.Entry(placeholder_text="Find text / Regex (or Prefix)")
        repl_entry = Gtk.Entry(placeholder_text="Replace with (or Suffix)")
        regex_chk = Gtk.CheckButton(label="Use Regular Expression", tooltip_text="Interpret the find text as a regular expression.")
        message_lbl = Gtk.Label(label="Choose a mode and enter a rename rule, then click Apply Bulk Rename.", xalign=0.0, wrap=True)
        preview_lbl = Gtk.Label(xalign=0.0, wrap=True)
        preview_scroll = Gtk.ScrolledWindow()
        preview_scroll.set_vexpand(True)
        preview_scroll.set_child(preview_lbl)

        def compute_renames() -> list[tuple[FileNode, str]]:
            mode = mode_combo.get_selected()
            f_txt = find_entry.get_text()
            r_txt = repl_entry.get_text()
            out: list[tuple[FileNode, str]] = []
            pattern = re.compile(f_txt) if mode == 0 and f_txt and regex_chk.get_active() else None
            for idx, n in enumerate(nodes, start=1):
                stem, ext = os.path.splitext(n.name) if not n.is_dir else (n.name, "")
                if mode == 0 and f_txt:
                    if regex_chk.get_active():
                        new_stem = pattern.sub(r_txt, stem)
                    else:
                        new_stem = stem.replace(f_txt, r_txt)
                    out.append((n, f"{new_stem}{ext}"))
                elif mode == 1:
                    tpl = f_txt or "{name}_{n}"
                    rendered = tpl.replace("{name}", stem).replace("{n}", f"{idx:03d}")
                    out.append((n, f"{rendered}{ext}"))
                elif mode == 2:
                    out.append((n, f"{f_txt}{stem}{r_txt}{ext}"))
                else:
                    out.append((n, n.name))
            return out

        def update_preview(*_w) -> None:
            try:
                pairs = compute_renames()
            except re.error as exc:
                preview_lbl.set_text("")
                message_lbl.set_text(f"Invalid regular expression: {exc}")
                return
            preview_lbl.set_text("\\n".join(f"{n.name}  ->  {new_name}" for n, new_name in pairs[:40]))
            if any(new_name != n.name for n, new_name in pairs):
                message_lbl.set_text("Review the preview, then click Apply Bulk Rename.")
            else:
                message_lbl.set_text("No names would change. Choose a mode and enter a matching rename rule.")

        for w in (find_entry, repl_entry):
            w.connect("changed", update_preview)
        mode_combo.connect("notify::selected", update_preview)
        regex_chk.connect("toggled", update_preview)
        update_preview()

        footer = Gtk.Box(spacing=8)
        cancel_btn = Gtk.Button(label="Cancel", tooltip_text="Close without renaming the selected items.")
        cancel_btn.connect("clicked", lambda *_: win.close())
        apply_btn = Gtk.Button(label="Apply Bulk Rename", tooltip_text="Rename the selected items according to the preview.")
        def do_apply(*_w) -> None:
            try:
                pairs = compute_renames()
            except re.error as exc:
                message_lbl.set_text(f"Invalid regular expression: {exc}")
                return
            renamed, error = self._apply_bulk_rename(pairs)
            if error:
                message_lbl.set_text(error)
                return
            win.close()
        apply_btn.connect("clicked", do_apply)
        footer.append(cancel_btn)
        footer.append(apply_btn)

        root.append(mode_combo)
        root.append(find_entry)
        root.append(repl_entry)
        root.append(regex_chk)
        root.append(message_lbl)
        root.append(preview_scroll)
        root.append(footer)
        win.present()

    def _apply_bulk_rename(self, pairs: list[tuple[FileNode, str]]) -> tuple[int, str | None]:
        plans = []
        targets = set()
        try:
            for node, new_name in pairs:
                if new_name == node.name:
                    continue
                if not new_name or new_name in (".", "..") or "/" in new_name or chr(0) in new_name:
                    raise ValueError(f"Invalid filename: {new_name!r}")
                target = os.path.join(os.path.dirname(node.path), new_name)
                if target in targets or os.path.lexists(target):
                    raise ValueError(f"Destination already exists or is duplicated: {target}")
                info = os.lstat(node.path)
                targets.add(target)
                plans.append((node.path, target, info.st_dev, info.st_ino))
        except (OSError, ValueError) as exc:
            return 0, f"Bulk rename not started: {exc}"
        if not plans:
            return 0, "No names would change. Choose a mode and enter a matching rename rule."

        renamed = []
        error = None
        for old_path, new_path, device, inode in plans:
            try:
                source = Gio.File.new_for_path(old_path)
                source.move(Gio.File.new_for_path(new_path), Gio.FileCopyFlags.NONE, None, None, None)
                renamed.append((old_path, new_path, device, inode))
            except (OSError, GLib.Error) as exc:
                error = f"Bulk rename stopped after {len(renamed)} item(s): {exc}"
                break
        if renamed:
            self.bulk_rename_undo = renamed
            self.bulk_undo_btn.set_sensitive(True)
            self._refresh_all()
            self.status_label.set_text(error or f"Bulk renamed {len(renamed)} item(s). Undo is available.")
        return len(renamed), error

    def _on_undo_bulk_rename(self, *_args) -> None:
        if not self.bulk_rename_undo:
            self.status_label.set_text("There is no bulk rename to undo.")
            return
        try:
            for old_path, new_path, device, inode in self.bulk_rename_undo:
                info = os.lstat(new_path)
                if (info.st_dev, info.st_ino) != (device, inode):
                    raise ValueError(f"Renamed item has changed: {new_path}")
                if os.path.lexists(old_path):
                    raise ValueError(f"Original name is already in use: {old_path}")
        except (OSError, ValueError) as exc:
            self._show_bulk_rename_error(f"Undo not started: {exc}")
            return

        undone = 0
        while self.bulk_rename_undo:
            old_path, new_path, device, inode = self.bulk_rename_undo[-1]
            try:
                info = os.lstat(new_path)
                if (info.st_dev, info.st_ino) != (device, inode):
                    raise ValueError(f"Renamed item has changed: {new_path}")
                Gio.File.new_for_path(new_path).move(Gio.File.new_for_path(old_path), Gio.FileCopyFlags.NONE, None, None, None)
            except (OSError, ValueError, GLib.Error) as exc:
                if undone:
                    self._refresh_all()
                self._show_bulk_rename_error(f"Undo stopped after {undone} item(s): {exc}")
                return
            self.bulk_rename_undo.pop()
            undone += 1
        self.bulk_undo_btn.set_sensitive(False)
        self._refresh_all()
        self.status_label.set_text(f"Undid bulk rename of {undone} item(s).")

    def _show_bulk_rename_error(self, message: str) -> None:
        self.status_label.set_text(message)
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12, margin_top=16, margin_bottom=16, margin_start=16, margin_end=16)
        win = self._create_dialog("Undo Rename", 500, 180, box, modal=True)
        box.append(Gtk.Label(label=message, xalign=0.0, wrap=True, selectable=True))
        close = Gtk.Button(label="Close", halign=Gtk.Align.END, tooltip_text="Close this message.")
        close.connect("clicked", lambda *_: win.close())
        box.append(close)
        win.present()

    def _on_properties(self, *_args) -> None:
        node = self._current_target_node()
        target_path = node.path if node else self.pane_dirs[self.active_pane]
        self.context_targets = []
        try:
            st = os.lstat(target_path)
            is_dir = stat.S_ISDIR(st.st_mode)
            oct_perm = oct(stat.S_IMODE(st.st_mode))[2:].zfill(4)
            sym_perm = stat.filemode(st.st_mode)
            mtime_str = datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S")
            uid_gid = f"{st.st_uid} : {st.st_gid}"
            raw_size = st.st_size
        except OSError as exc:
            self.status_label.set_text(f"Unable to inspect properties: {exc}")
            return

        outer = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, margin_top=16, margin_bottom=16, margin_start=18, margin_end=18)
        win = self._create_dialog(f"Properties — {os.path.basename(target_path) or target_path}", 540, 420, outer)

        grid = Gtk.Grid(column_spacing=16, row_spacing=8)
        rows = [
            ("Name", os.path.basename(target_path) or "/"),
            ("Type", "Folder (inode/directory)" if is_dir else "File"),
            ("Location", os.path.dirname(target_path) or "/"),
            ("Full Path", target_path),
            ("Size", "Counting items..." if is_dir else f"{format_size_human(raw_size, False)} ({raw_size:,} bytes)"),
            ("Permissions", f"{sym_perm}  (chmod {oct_perm})"),
            ("Owner UID : GID", uid_gid),
            ("Modified", mtime_str),
        ]
        value_labels: dict[str, Gtk.Label] = {}
        for idx, (k, v) in enumerate(rows):
            kl = Gtk.Label(label=k, xalign=0.0)
            kl.add_css_class("dim-label")
            vl = Gtk.Label(label=v, xalign=0.0, selectable=True, wrap=True)
            value_labels[k] = vl
            grid.attach(kl, 0, idx, 1, 1)
            grid.attach(vl, 1, idx, 1, 1)

        digest_k = Gtk.Label(label="SHA-256" if not is_dir else "Contents", xalign=0.0)
        digest_k.add_css_class("dim-label")
        digest_v = Gtk.Label(label="Calculating..." if not is_dir else "Scanning folder...", xalign=0.0, selectable=True, wrap=True)
        grid.attach(digest_k, 0, len(rows), 1, 1)
        grid.attach(digest_v, 1, len(rows), 1, 1)

        outer.append(grid)

        def bg_details() -> None:
            if is_dir:
                items = 0
                try:
                    with os.scandir(target_path) as it:
                        for _ in it:
                            items += 1
                            if items >= 10000:
                                break
                    summary = f"{items}+ items" if items >= 10000 else f"{items} items"
                except OSError:
                    summary = "Permission denied"
                GLib.idle_add(lambda: (value_labels["Size"].set_text(summary), digest_v.set_text(summary)) and False)
            else:
                digest = compute_sha256(target_path)
                GLib.idle_add(lambda: digest_v.set_text(digest) and False)

        threading.Thread(target=bg_details, daemon=True).start()

        close_btn = Gtk.Button(label="Close", tooltip_text="Close this window.")
        close_btn.connect("clicked", lambda *_: win.close())
        outer.append(close_btn)
        win.present()

    def _on_compare_files(self, *_args) -> None:
        files = [n for n in self._selected_nodes() if not n.is_dir]
        self.context_targets = []
        if len(files) < 2 and self.split_mode:
            left_f = [n for n in self._selected_nodes(0) if not n.is_dir]
            right_f = [n for n in self._selected_nodes(1) if not n.is_dir]
            if left_f and right_f and left_f[0].path != right_f[0].path:
                files = [left_f[0], right_f[0]]
        if len(files) < 2:
            self.status_label.set_text("Select 2 files (or 1 in each split pane) to compare")
            return
        a, b = files[0], files[1]
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8, margin_top=12, margin_bottom=12, margin_start=14, margin_end=14)
        win = self._create_dialog(f"Compare: {a.name} vs {b.name}", 860, 600, box)
        meta = Gtk.Label(
            label=f"A: {a.path} ({a.size:,} B · sha256:{compute_sha256(a.path)[:16]})\\n"
                  f"B: {b.path} ({b.size:,} B · sha256:{compute_sha256(b.path)[:16]})",
            xalign=0.0,
            selectable=True,
        )
        box.append(meta)

        try:
            lines_a = Path(a.path).read_text(encoding="utf-8", errors="ignore").splitlines(keepends=True)
            lines_b = Path(b.path).read_text(encoding="utf-8", errors="ignore").splitlines(keepends=True)
            diff_text = "".join(difflib.unified_diff(lines_a, lines_b, fromfile=a.name, tofile=b.name)) or "Files are text-identical."
        except OSError as exc:
            diff_text = f"Unable to read files: {exc}"

        tv = Gtk.TextView(editable=False, monospace=True)
        tv.get_buffer().set_text(diff_text)
        scroll = Gtk.ScrolledWindow()
        scroll.set_vexpand(True)
        scroll.set_child(tv)
        box.append(scroll)
        close_btn = Gtk.Button(label="Close", tooltip_text="Close this window.")
        close_btn.connect("clicked", lambda *_: win.close())
        box.append(close_btn)
        win.present()

    def _on_rename(self, *_args) -> None:
        node = self._current_target_node()
        self.context_targets = []
        if not node:
            return
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, margin_top=16, margin_bottom=16, margin_start=16, margin_end=16)
        win = self._create_dialog("Rename Item", 420, 200, box)
        box.append(Gtk.Label(label=f"Rename '{node.name}':", xalign=0.0))
        entry = Gtk.Entry()
        entry.set_text(node.name)
        box.append(entry)
        footer = Gtk.Box(spacing=8)
        cancel_btn = Gtk.Button(label="Cancel", tooltip_text="Close without renaming the item.")
        cancel_btn.connect("clicked", lambda *_: win.close())
        ok_btn = Gtk.Button(label="Rename", tooltip_text="Rename the selected item.")

        def do_ok(*_w) -> None:
            new_name = entry.get_text()
            win.close()
            self._apply_rename(node, new_name)

        entry.connect("activate", do_ok)
        ok_btn.connect("clicked", do_ok)
        footer.append(cancel_btn)
        footer.append(ok_btn)
        box.append(footer)
        win.present()

    def _apply_rename(self, node: FileNode, new_name: str) -> None:
        if new_name.strip():
            os.rename(node.path, os.path.join(os.path.dirname(node.path), new_name.strip()))
            self._refresh_all()

    def _on_new_folder(self, *_args) -> None:
        node = self._current_target_node()
        base_dir = node.path if (self.context_is_tree and node and node.is_dir) else self.pane_dirs[self.active_pane]
        self.context_targets = []
        target = unique_dest_path(base_dir, "New Folder")
        os.makedirs(target, exist_ok=True)
        self._refresh_all()

    def _on_trash(self, *_args) -> None:
        nodes = self._selected_nodes()
        self.context_targets = []
        if nodes:
            for n in nodes:
                subprocess.run(["gio", "trash", n.path], check=False)
            self._refresh_all()

    def _on_copy_path(self, *_args) -> None:
        nodes = self._selected_nodes()
        self.context_targets = []
        text = "\\n".join(n.path for n in nodes) if nodes else self.pane_dirs[self.active_pane]
        Gdk.Display.get_default().get_clipboard().set(text)
        self.status_label.set_text(f"Copied {len(nodes) or 1} path(s)")

    def _on_compress_zip(self, *_args) -> None:
        node = self._current_target_node()
        self.context_targets = []
        if not node:
            return
        zip_path = f"{node.path}.zip"
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
            if node.is_dir:
                for root, _dirs, files in os.walk(node.path):
                    for f in files:
                        full = os.path.join(root, f)
                        zf.write(full, os.path.relpath(full, os.path.dirname(node.path)))
            else:
                zf.write(node.path, os.path.basename(node.path))
        self._refresh_all()

    def _on_extract_here(self, *_args) -> None:
        node = self._current_target_node()
        self.context_targets = []
        if node and node.path.endswith(".zip"):
            with zipfile.ZipFile(node.path, "r") as zf:
                zf.extractall(self.pane_dirs[self.active_pane])
            self._refresh_all()

    def _on_open_terminal(self, *_args) -> None:
        node = self._current_target_node()
        self.context_targets = []
        cwd = node.path if node and node.is_dir else self.pane_dirs[self.active_pane]
        subprocess.Popen(["x-terminal-emulator", f"--working-directory={cwd}"])

    def _on_edit_shortcuts(self, *_args) -> None:
        outer = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, margin_top=14, margin_bottom=14, margin_start=16, margin_end=16)
        win = self._create_dialog("Keyboard Shortcut Manager", 640, 560, outer, handle_escape=False)

        draft = dict(self.custom_accels)
        recording_action: dict[str, str | None] = {"id": None}
        buttons: dict[str, Gtk.Button] = {}
        notice_lbl = Gtk.Label(label="Click any hotkey button to press a new combination (Esc cancels or closes).", xalign=0.0)
        outer.append(notice_lbl)

        scroll = Gtk.ScrolledWindow()
        scroll.set_vexpand(True)
        rows_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)

        for act, label, default_accel in DEFAULT_GTK_ACCELS:
            row = Gtk.Box(spacing=10)
            lbl = Gtk.Label(label=label, xalign=0.0)
            lbl.set_hexpand(True)
            key_btn = Gtk.Button(label=draft.get(act) or "Unassigned", tooltip_text=f"Record a new keyboard shortcut for {label}.")
            key_btn.set_size_request(180, -1)

            def on_start_record(_b, a=act) -> None:
                recording_action["id"] = a
                for aid, btn in buttons.items():
                    btn.set_label("Press keys..." if aid == a else (draft.get(aid) or "Unassigned"))
                notice_lbl.set_text(f"Recording shortcut for '{dict((x, y) for x, y, _ in DEFAULT_GTK_ACCELS)[a]}'...")

            def on_reset_one(_b, a=act, d=default_accel) -> None:
                draft[a] = d
                buttons[a].set_label(d)

            key_btn.connect("clicked", on_start_record)
            reset_btn = Gtk.Button(label="Reset", tooltip_text=f"Restore the default shortcut for {label}.")
            reset_btn.connect("clicked", on_reset_one)
            buttons[act] = key_btn
            row.append(lbl)
            row.append(key_btn)
            row.append(reset_btn)
            rows_box.append(row)

        scroll.set_child(rows_box)
        outer.append(scroll)

        key_ctrl = Gtk.EventControllerKey()

        def on_key_pressed(_ctrl, keyval: int, _keycode: int, state: Gdk.ModifierType) -> bool:
            act = recording_action["id"]
            if not act:
                if keyval == Gdk.KEY_Escape:
                    win.close()
                    return True
                return False
            if keyval == Gdk.KEY_Escape and not (state & Gtk.ModifierType.CONTROL_MASK):
                recording_action["id"] = None
                buttons[act].set_label(draft.get(act) or "Unassigned")
                notice_lbl.set_text("Cancelled recording.")
                return True
            if keyval in (Gdk.KEY_Control_L, Gdk.KEY_Control_R, Gdk.KEY_Shift_L, Gdk.KEY_Shift_R, Gdk.KEY_Alt_L, Gdk.KEY_Alt_R, Gdk.KEY_Super_L, Gdk.KEY_Super_R):
                return True
            accel = Gtk.accelerator_name(keyval, state & Gtk.accelerator_get_default_mod_mask())
            if not accel:
                return True
            for other_act, other_accel in list(draft.items()):
                if other_act != act and other_accel == accel:
                    draft[other_act] = ""
                    if other_act in buttons:
                        buttons[other_act].set_label("Unassigned")
            draft[act] = accel
            buttons[act].set_label(accel)
            recording_action["id"] = None
            notice_lbl.set_text(f"Assigned {accel} to {act}")
            return True

        key_ctrl.connect("key-pressed", on_key_pressed)
        win.add_controller(key_ctrl)

        footer = Gtk.Box(spacing=8)
        cancel_btn = Gtk.Button(label="Cancel", tooltip_text="Close without saving shortcut changes.")
        cancel_btn.connect("clicked", lambda *_: win.close())
        reset_all_btn = Gtk.Button(label="Reset All Defaults", tooltip_text="Restore all default shortcuts; save to apply the changes.")

        def on_reset_all(*_w) -> None:
            for act, _lbl, default_accel in DEFAULT_GTK_ACCELS:
                draft[act] = default_accel
                buttons[act].set_label(default_accel)

        reset_all_btn.connect("clicked", on_reset_all)
        save_btn = Gtk.Button(label="Save Shortcuts", tooltip_text="Save and apply the shortcut changes.")

        def on_save(*_w) -> None:
            self.custom_accels = draft
            save_gtk_accels(draft)
            self._apply_shortcuts()
            self.status_label.set_text("Saved custom keyboard shortcuts")
            win.close()

        save_btn.connect("clicked", on_save)
        footer.append(cancel_btn)
        footer.append(reset_all_btn)
        footer.append(save_btn)
        outer.append(footer)
        win.present()

    def _resolve_kryptlock_bin(self, path: str | None = None) -> str | None:
        configured = (path if path is not None else self.kryptlock_profile.get("binaryPath", "")).strip()
        if configured:
            expanded = os.path.expanduser(configured)
            if os.path.isfile(expanded) and os.access(expanded, os.X_OK):
                return expanded
            found = shutil.which(configured)
            if found:
                return found
        return shutil.which("kryptlock")

    def _resolve_kryptlock_gui(self, path: str | None = None) -> str | None:
        configured = self._resolve_kryptlock_bin(path)
        if configured and os.path.basename(configured) != "kryptlock":
            return configured
        if configured:
            sibling = os.path.join(os.path.dirname(configured), "kryptlock-gui")
            if os.path.isfile(sibling) and os.access(sibling, os.X_OK):
                return sibling
        return shutil.which("kryptlock-gui")

    def _kryptlock_error(self, message: str) -> None:
        self.status_label.set_text(message)
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, margin_top=16, margin_bottom=16, margin_start=16, margin_end=16)
        win = self._create_dialog("KryptLock", 480, 160, box)
        box.append(Gtk.Label(label=message, xalign=0.0, wrap=True))
        box.append(Gtk.Label(label="Open the link, download the .deb from GitHub, then install it.", xalign=0.0, wrap=True))
        link = Gtk.LinkButton.new_with_label(
            "https://github.com/rpkirchin-creator/Linux-KryptLock/blob/main/kryptlock_1.5.0_all.deb",
            "Open KryptLock download page",
        )
        link.set_tooltip_text("Open the KryptLock download page in your browser.")
        link.set_halign(Gtk.Align.START)

        def on_install_link(_link) -> bool:
            GLib.idle_add(win.close)
            return False

        link.connect("activate-link", on_install_link)
        box.append(link)
        close = Gtk.Button(label="Close", tooltip_text="Close this message.")
        close.connect("clicked", lambda *_: win.close())
        box.append(close)
        win.present()

    def _launch_kryptlock(self, action: str | None, nodes: list[FileNode], path: str | None = None) -> bool:
        gui = self._resolve_kryptlock_gui(path)
        if not gui:
            self._kryptlock_error("KryptLock GUI was not found. Install KryptLock or configure its app path.")
            return False
        args = [gui]
        if action:
            args.extend([f"--{action}", "--", *[node.path for node in nodes]])
        try:
            process = subprocess.Popen(args, start_new_session=True)
        except OSError as exc:
            self._kryptlock_error(f"Unable to launch KryptLock: {exc}")
            return False

        def check_launch() -> bool:
            code = process.poll()
            if code is not None and code != 0:
                self._kryptlock_error(f"KryptLock exited with error {code}. Check its installation and launch output.")
            return False

        GLib.timeout_add(1200, check_launch)
        self.status_label.set_text("Opening KryptLock")
        return True

    def _on_kryptlock_encrypt(self, *_args) -> None:
        nodes = self._selected_nodes()
        self.context_targets = []
        if not nodes:
            self._kryptlock_error("Select one or more files or folders to encrypt with KryptLock.")
            return
        self._launch_kryptlock("pack", nodes)

    def _on_kryptlock_decrypt(self, *_args) -> None:
        nodes = self._selected_nodes()
        self.context_targets = []
        if len(nodes) != 1 or nodes[0].is_dir or not nodes[0].name.lower().endswith(".klock"):
            self._kryptlock_error("Select one .klock file to decrypt with KryptLock.")
            return
        self._launch_kryptlock("unpack", nodes)

    def _on_kryptlock_verify(self, *_args) -> None:
        nodes = [n for n in self._selected_nodes() if not n.is_dir]
        self.context_targets = []
        if not nodes:
            self.status_label.set_text("Select a file to compute its SHA-256 digest")
            return
        lines = [f"{n.name}: {compute_sha256(n.path)}" for n in nodes[:8]]
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, margin_top=14, margin_bottom=14, margin_start=16, margin_end=16)
        win = self._create_dialog("KryptLock SHA-256 Verification", 640, 300, box)
        tv = Gtk.TextView(editable=False, monospace=True)
        tv.get_buffer().set_text("\\n".join(lines))
        scroll = Gtk.ScrolledWindow()
        scroll.set_vexpand(True)
        scroll.set_child(tv)
        box.append(scroll)
        close_btn = Gtk.Button(label="Close", tooltip_text="Close this window.")
        close_btn.connect("clicked", lambda *_: win.close())
        box.append(close_btn)
        win.present()

    def _on_kryptlock_vault(self, *_args) -> None:
        nodes = self._selected_nodes()
        self.context_targets = []
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, margin_top=14, margin_bottom=14, margin_start=16, margin_end=16)
        win = self._create_dialog("KryptLock App Bridge", 600, 250, box)
        detected = self._resolve_kryptlock_gui()
        box.append(Gtk.Label(label=f"Detected KryptLock GUI: {detected or 'Not found'}", xalign=0.0))
        if nodes:
            box.append(Gtk.Label(label=f"Selected items: {len(nodes)}", xalign=0.0))

        bin_entry = Gtk.Entry()
        bin_entry.set_text(self.kryptlock_profile.get("binaryPath", KRYPTLOCK_DEFAULT_BIN) or KRYPTLOCK_DEFAULT_BIN)
        box.append(Gtk.Label(label="KryptLock Binary / GUI Path:", xalign=0.0))
        box.append(bin_entry)

        footer = Gtk.Box(spacing=8)
        cancel_btn = Gtk.Button(label="Cancel", tooltip_text="Close without changing or launching KryptLock.")
        cancel_btn.connect("clicked", lambda *_: win.close())
        footer.append(cancel_btn)

        launch_btn = Gtk.Button(label="Launch KryptLock", tooltip_text="Open KryptLock with any selected items.")

        def on_launch(*_w) -> None:
            action = None
            if nodes:
                action = "unpack" if len(nodes) == 1 and not nodes[0].is_dir and nodes[0].name.lower().endswith(".klock") else "pack"
            if self._launch_kryptlock(action, nodes, bin_entry.get_text()):
                win.close()

        launch_btn.connect("clicked", on_launch)
        footer.append(launch_btn)

        save_btn = Gtk.Button(label="Save KryptLock Bridge Config", tooltip_text="Save the configured KryptLock executable path.")

        def on_save(*_w) -> None:
            profile = dict(self.kryptlock_profile)
            profile["binaryPath"] = bin_entry.get_text().strip() or KRYPTLOCK_DEFAULT_BIN
            try:
                save_kryptlock_profile(profile)
            except OSError as exc:
                self._kryptlock_error(f"Unable to save KryptLock configuration: {exc}")
                return
            self.kryptlock_profile = profile
            self.status_label.set_text(f"Saved KryptLock binary path: {self.kryptlock_profile['binaryPath']}")
            win.close()

        save_btn.connect("clicked", on_save)
        footer.append(save_btn)
        box.append(footer)
        win.present()


def _report_fatal_error(exc: BaseException) -> None:
    tb = traceback.format_exc()
    try:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        LOG_PATH.write_text(tb, encoding="utf-8")
    except OSError:
        pass
    print(tb, file=sys.stderr)
    if shutil.which("zenity"):
        try:
            subprocess.Popen(["zenity", "--error", "--title=Velox Files Error", "--text", f"Startup error ({exc}). See {LOG_PATH}"])
        except OSError:
            pass


class VeloxApp(Adw.Application):
    def __init__(self) -> None:
        super().__init__(
            application_id="${appId}",
            flags=Gio.ApplicationFlags.HANDLES_OPEN | Gio.ApplicationFlags.NON_UNIQUE,
        )

    def do_startup(self) -> None:
        Adw.Application.do_startup(self)
        mgr = Adw.StyleManager.get_default()
        if mgr:
            mgr.set_color_scheme(Adw.ColorScheme.FORCE_LIGHT)
        quit_act = Gio.SimpleAction.new("quit", None)
        quit_act.connect("activate", lambda *_: self._force_quit())
        self.add_action(quit_act)
        self.set_accels_for_action("app.quit", ["<Primary>q"])

    def _force_quit(self) -> None:
        for w in list(self.get_windows()):
            try:
                w.close()
            except Exception:
                pass
        self.quit()

    def do_activate(self) -> None:
        try:
            win = VeloxWindow(self, str(Path.home()))
            win.present()
        except Exception as exc:
            _report_fatal_error(exc)
            raise

    def do_open(self, files, _n_files: int, _hint: str) -> None:
        try:
            start = files[0].get_path() if files else str(Path.home())
            win = VeloxWindow(self, start)
            win.present()
        except Exception as exc:
            _report_fatal_error(exc)
            raise


if __name__ == "__main__":
    try:
        GLib.set_prgname("${appId}")
        GLib.set_application_name("Velox Files")
        signal.signal(signal.SIGTERM, lambda *_: os._exit(0))
        signal.signal(signal.SIGINT, lambda *_: os._exit(0))
        exit_code = VeloxApp().run(sys.argv)
        os._exit(exit_code)
    except Exception as exc:
        _report_fatal_error(exc)
        os._exit(1)
`;
}

export function generateDebianPackageFiles(
  config: DebBuildConfig,
  kryptIconBase64?: string,
): DebVirtualFile[] {
  const pkg = sanitizePackageName(config.packageName);
  const ver = sanitizeVersion(config.version);
  const appId = resolveAppId(pkg);
  const arch = config.architecture || 'amd64';
  const maintainer = config.maintainer.trim() || 'Rk<rpkirchin@gmail.com>';
  const desc =
    config.description.trim() ||
    'High-efficiency GTK4 file manager with virtualized tree, Nautilus Scripts, and trigram search';

  const mainBinary = buildMainBinaryPy(config);
  const indexerPy = buildIndexerPy(config);
  const kryptIconB64 = kryptIconBase64 ?? null;

  const desktopEntry = `[Desktop Entry]
Version=1.8
Name=Velox-fileMan-kryptLock
GenericName=File Manager
Comment=High-efficiency file manager with virtualized tree, Nautilus Scripts, and trigram search
TryExec=/usr/bin/${pkg}
Exec=/usr/bin/${pkg} %U
Icon=${pkg}
Terminal=false
Type=Application
Categories=System;FileTools;FileManager;Utility;
${config.setDefaultFileManager ? 'MimeType=inode/directory;\n' : ''}StartupNotify=true
StartupWMClass=${appId}
`;

  const systemdUnit = `[Unit]
Description=${pkg} Real-Time Trigram Name & Content Search Indexer
After=graphical-session.target

[Service]
Type=simple
ExecStart=/usr/bin/python3 /usr/share/${pkg}/indexer.py --watch${config.indexFileContent ? '' : ' --no-content'}
Restart=on-failure
RestartSec=10
Nice=15
IOSchedulingClass=idle

[Install]
WantedBy=default.target
`;

  const postinst = `#!/bin/sh
set -e

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q /usr/share/icons/hicolor || true
fi
${
  config.setDefaultFileManager
    ? `
if command -v update-mime-database >/dev/null 2>&1; then
  update-mime-database /usr/share/mime >/dev/null 2>&1 || true
fi
`
    : ''
}${
  config.enableTrigramDaemon
    ? `
if command -v systemctl >/dev/null 2>&1; then
  systemctl --global enable ${pkg}-indexer.service >/dev/null 2>&1 || true
fi
`
    : ''
}
exit 0
`;

  const prerm = `#!/bin/sh
set -e
${
  config.enableTrigramDaemon
    ? `
if [ "$1" = "remove" ] || [ "$1" = "purge" ]; then
  if command -v systemctl >/dev/null 2>&1; then
    systemctl --global disable ${pkg}-indexer.service >/dev/null 2>&1 || true
  fi
fi
`
    : ''
}
exit 0
`;

  const copyright = `Format: https://www.debian.org/doc/packaging-manuals/copyright-format/1.0/
Upstream-Name: ${pkg}
Source: https://veloxfiles.org

Files: *
Copyright: 2026 ${maintainer}
License: GPL-3.0+
 On Debian and Ubuntu systems, the complete text of the GNU General Public
 License version 3 can be found in '/usr/share/common-licenses/GPL-3'.
`;

  const kryptBin = config.kryptLockCommand?.trim() || '/usr/bin/kryptlock';
  const readme = `# ${pkg} (${ver} · ${arch})

A high-efficiency Ubuntu GTK4 + Libadwaita file manager packaged in Debian \`.deb\` format for x86_64/amd64 workstations.

## Features
- **Virtualized Directory Tree & Split View (\`F3\`)**: Fast \`Gtk.TreeListModel\` tree + dual-pane copy/move and drag-and-drop.
- **Hidden & System Files**: Toggle dotfiles & \`~\` backups (\`Ctrl+H\`) and OS system directories (\`Ctrl+Shift+H\`).
- **Async Copy/Move Queue**: Progress strip with cancel button and Conflict Dialog (**Overwrite / Skip / Keep Both**).
- **Bulk Rename (\`Shift+F2\`) & File Compare (\`Ctrl+Shift+C\`)**: Regex/numbering rename + SHA-256 and unified diff inspection.
- **Undo Rename**: Undo the latest bulk rename during this session if its original names are free and the renamed items have not been replaced. Select a rename rule and click **Apply Bulk Rename**; the path bar's **Go** button only navigates.
- **Bulk Rename Help**: Hover over **Bulk Rename** for instructions. Other controls also have hover explanations.
- **Places**: Common folders and local Nautilus bookmarks (not browsing history); remote bookmarks are shown as unsupported. Choosing a location also reveals and selects it in the folder tree without changing the hidden-files setting.
- **About**: Shows the app title, creator, and GitHub repository.
- **KryptLock App Integration (\`Ctrl+Shift+K\`)**: Right-click **KryptLock** to open the installed KryptLock GUI with selected files or folders staged for packing, or one \`.klock\` file ready to unpack. The executable path is configured in \`~/.config/velox-files/kryptlock.json\` (default \`${kryptBin}\`). Install a KryptLock version supporting \`--pack\` and \`--unpack\` handoff.
- **Folder handoff**: Choose **Encrypt with KryptLock** on a folder in the sidebar tree or file list. KryptLock previews the staged folder contents.
- **Keyboard Shortcut Manager (\`Ctrl+K\`)**: Customize hotkeys live and persist them to \`~/.config/velox-files/shortcuts.json\`.
- **Pausable SQLite FTS5 Search**: Real-time trigram name + content indexing with \`*.txt\` glob support.

## Installation on Ubuntu
\`\`\`bash
sudo apt update
sudo apt install ./${pkg}_${ver}_${arch}.deb
\`\`\`

Optional suggested packages for KryptLock GUI/fallback scripts:
\`\`\`bash
sudo apt install -y zenity openssl
\`\`\`

## Controlling the SQLite FTS5 Indexer
\`\`\`bash
/usr/share/${pkg}/indexer.py --pause   # Pause indexing (SIGUSR1)
/usr/share/${pkg}/indexer.py --resume  # Resume indexing (SIGUSR2)
/usr/share/${pkg}/indexer.py --stop    # Stop daemon (SIGTERM)
\`\`\`

## Editing & Recompiling in VS Code
1. Install Ubuntu build & GTK4 dependencies:
\`\`\`bash
sudo apt update
sudo apt install -y dpkg-dev python3 python3-gi gir1.2-gtk-4.0 gir1.2-adw-1 xdg-utils openssl zenity
\`\`\`
2. Extract the \`.deb\` payload & control files and open in VS Code:
\`\`\`bash
dpkg-deb -R ${pkg}_${ver}_${arch}.deb ./${pkg}-src
code ./${pkg}-src
\`\`\`
3. Edit \`usr/bin/${pkg}\`, \`usr/share/${pkg}/indexer.py\`, or \`DEBIAN/control\`, validate Python syntax, and recompile:
\`\`\`bash
python3 -m py_compile ./${pkg}-src/usr/bin/${pkg} ./${pkg}-src/usr/share/${pkg}/indexer.py
chmod 0755 ./${pkg}-src/usr/bin/${pkg} ./${pkg}-src/usr/share/${pkg}/indexer.py ./${pkg}-src/DEBIAN/postinst ./${pkg}-src/DEBIAN/prerm
dpkg-deb --build --root-owner-group ./${pkg}-src ${pkg}_${ver}_${arch}.deb
\`\`\`
`;

  const payloadFiles: DebVirtualFile[] = [
    {
      path: `usr/bin/${pkg}`,
      mode: '0755',
      sizeBytes: Buffer.byteLength(mainBinary, 'utf8'),
      content: mainBinary,
      summary: 'GTK4 app with Multi-Select, Split View (F3), Ctrl+H Hidden, KryptLock submenu, Custom Shortcuts & Async Copy/Compare',
    },
    {
      path: `usr/share/${pkg}/indexer.py`,
      mode: '0755',
      sizeBytes: Buffer.byteLength(indexerPy, 'utf8'),
      content: indexerPy,
      summary: 'Pausable/stoppable SQLite FTS5 trigram + glob (*.txt) indexer',
    },
    {
      path: `usr/share/applications/${appId}.desktop`,
      mode: '0644',
      sizeBytes: Buffer.byteLength(desktopEntry, 'utf8'),
      content: desktopEntry,
      summary: 'Ubuntu desktop launcher & taskbar-pinnable entry matching application_id',
    },
    {
      path: `usr/share/doc/${pkg}/copyright`,
      mode: '0644',
      sizeBytes: Buffer.byteLength(copyright, 'utf8'),
      content: copyright,
      summary: 'Debian machine-readable copyright file',
    },
    {
      path: `usr/share/doc/${pkg}/README.md`,
      mode: '0644',
      sizeBytes: Buffer.byteLength(readme, 'utf8'),
      content: readme,
      summary: 'Ubuntu installation, KryptLock bridge, shortcut manager & VS Code build docs',
    },
  ];

  // Embed krypt.png brand icon only when available at build time so we never
  // ship corrupt 0-byte icon files that would fall back to the default icon.
  if (kryptIconB64) {
    payloadFiles.push(
      {
        path: `usr/share/${pkg}/icons/krypt.png`,
        mode: '0644',
        sizeBytes: Buffer.from(kryptIconB64, 'base64').length,
        content: kryptIconB64,
        encoding: 'base64',
        summary: 'KryptLock brand icon used by the desktop entry and header bar',
      },
      {
        path: `usr/share/icons/hicolor/256x256/apps/${pkg}.png`,
        mode: '0644',
        sizeBytes: Buffer.from(kryptIconB64, 'base64').length,
        content: kryptIconB64,
        encoding: 'base64',
        summary: 'Hicolor theme icon so the desktop launcher resolves Icon=${pkg}',
      }
    );
  }

  if (config.enableTrigramDaemon) {
    payloadFiles.push({
      path: `usr/lib/systemd/user/${pkg}-indexer.service`,
      mode: '0644',
      sizeBytes: Buffer.byteLength(systemdUnit, 'utf8'),
      content: systemdUnit,
      summary: 'Systemd user daemon for real-time name & content trigram indexing',
    });
  }

  const totalBytes = payloadFiles.reduce((acc, f) => acc + f.sizeBytes, 0);
  const installedSizeKb = Math.max(24, Math.ceil(totalBytes / 1024));

  const control = `Package: ${pkg}
Version: ${ver}
Section: utils
Priority: optional
Architecture: ${arch}
Maintainer: ${maintainer}
Installed-Size: ${installedSizeKb}
Depends: python3 (>= 3.10), python3-gi, gir1.2-gtk-4.0, gir1.2-adw-1, xdg-utils
Recommends: x-terminal-emulator, p7zip-full, kryptlock
Suggests: zenity, openssl
Description: ${desc}
 Velox-fileManager/kryptLock provides a virtualized Gtk.TreeListModel directory tree,
 Dual-Pane Split View (F3), Ctrl+H dotfiles toggle, Gtk.MultiSelection,
 non-blocking async copy/move queue with conflict resolution, Bulk Rename,
 File Compare (SHA-256 + unified diff), dynamic Nautilus Scripts
 (~/.local/share/nautilus/Scripts), Email To, Hover Preview, Light/Dark themes,
 and a pausable/stoppable SQLite FTS5 trigram + glob search indexer.
`;

  const controlFiles: DebVirtualFile[] = [
    {
      path: 'DEBIAN/control',
      mode: '0644',
      sizeBytes: Buffer.byteLength(control, 'utf8'),
      content: control,
      summary: 'Debian package control metadata & dependencies',
    },
    {
      path: 'DEBIAN/postinst',
      mode: '0755',
      sizeBytes: Buffer.byteLength(postinst, 'utf8'),
      content: postinst,
      summary: 'Post-installation desktop database & indexer hook',
    },
    {
      path: 'DEBIAN/prerm',
      mode: '0755',
      sizeBytes: Buffer.byteLength(prerm, 'utf8'),
      content: prerm,
      summary: 'Pre-removal cleanup script',
    },
  ];

  return [...controlFiles, ...payloadFiles];
}
