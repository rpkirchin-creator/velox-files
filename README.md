# Velox-fileManager/kryptLock (`velox-files_1.5.0_amd64.deb`)

A high-efficiency GTK4 + Libadwaita file manager for **Ubuntu (`x86_64` / `amd64`)**, built alongside an interactive React + Express `.deb` builder workspace targeting **Node `v20.20.2`** and **npm `10.8.2`**.

![Alt text describing the screenshot](screenshot1.png)




![Alt text describing the screenshot](screenshot2.png)



![Alt text describing the screenshot](screenshot3.png)


## Key Features

- **Virtualized Collapsible Tree & Table**: Smooth navigation across large directory hierarchies without lag.
  - Choosing a location from **Places** also reveals and selects it in the folder tree, including hidden paths such as Trash, without changing the hidden-files setting.
  - **Places** lists common folders and local Nautilus bookmarks, not browsing history. Remote bookmarks are shown as unsupported; bookmark changes appear when the menu is reopened.
- **About**: Shows the app title, creator, and GitHub repository.
- **Real-Time SQLite FTS5 Trigram & Glob Search**: Instant filename and file-content indexing supporting globs (`*.txt`), extension filters (`ext:py`), size/date filters, plus inline **Pause**, **Resume**, and **Stop** indexer controls (`SIGUSR1` / `SIGUSR2` / `SIGTERM`).
- **Dual-Pane Split View (`F3`) & Multi-Select**: Side-by-side directory browsing, cross-pane **Copy/Move to Other Pane**, drag-and-drop, and multi-item selection.
- **Hidden & System Files Visibility**: Toggle `.dotfiles`, `~` backups, and `.hidden` manifest entries (`Ctrl+H`), plus OS system directories such as `/etc`, `/usr`, `/var`, `/boot`, and `/proc` (`Ctrl+Shift+H`).
- **Non-Blocking Async Transfers & Conflict Dialog**: Background copy/move progress bar with cancel support and **Overwrite / Skip / Keep Both / Apply to All** resolution.
- **Power Tools**: **Bulk Rename** (`Shift+F2`, regex, find/replace, numbering, casing) and **File Compare** (`Ctrl+Shift+C`, SHA-256 + unified diff).
  - In the native app, select files, click **Bulk Rename**, choose a rule and click **Apply Bulk Rename**. The path bar's **Go** button navigates folders instead.
  - Hover over **Bulk Rename** for step-by-step instructions. Other controls also have hover explanations.
  - **Undo Rename** restores the latest bulk rename in the current session when its original names are free and the renamed items have not been replaced. Conflicts are reported without overwriting files.
- **Nautilus Scripts & Email To**: Discovers executable scripts in `/home/bernie/.local/share/nautilus/Scripts` and includes **Email To...** (`xdg-email`) in the right-click menu.
- **KryptLock Vault & Ubuntu App Bridge (`Ctrl+Shift+K`)**:
  - Accessible directly from the **KryptLock icon next to Velox Files** top-left, the toolbar, or the right-click context menu.
  - The packaged app opens the installed KryptLock GUI with selected files or folders staged for packing, or one `.klock` archive ready to unpack. Configure its executable path in the bridge if needed.
  - Right-click a folder in the sidebar tree or a file or folder in the file list and select **Encrypt with KryptLock**. KryptLock automatically previews staged folders and their contents.
  - The web preview includes simulated encryption and executable bash helpers for `~/.local/share/nautilus/Scripts`.
  - Rebuild and install both Velox Files and KryptLock after updating their sources to enable this handoff.
- **Keyboard Shortcut Manager (`Ctrl+K`)**: Live key capture, conflict resolution, `shortcuts.json` export, and `~/.config/velox-files/shortcuts.json` persistence.
- **Hover Mini Preview & Light/Dark Theme**: Optional hover inspection, including image thumbnails in the packaged app, and instant Light/Dark Adwaita theme switching.

---

## Requirements

- **Node.js**: `v20.20.2`
- **npm**: `10.8.2`
- **Architecture**: `x86_64` (`amd64`)
- **Ubuntu Packaging & Runtime Dependencies**:
  ```bash
  sudo apt update
  sudo apt install -y dpkg-dev python3 python3-gi gir1.2-gtk-4.0 gir1.2-adw-1 xdg-utils openssl zenity
  ```

---

## Development & Building (VS Code / Terminal)

```bash
# Install Node dependencies (Node v20.20.2 / npm 10.8.2)
npm install

# Run full-stack Express + Vite workspace on port 3000
npm run dev

# Type-check & production Vite bundle
npm run lint
npm run build
```

Built-in VS Code tasks and recommended extensions live in `.vscode/tasks.json` (`Ctrl+Shift+B`) and `.vscode/extensions.json`.

---

## Installing or Recompiling the `.deb` Package on Ubuntu

### Install Generated `.deb`
```bash
sudo apt update
sudo apt install ./velox-files_1.5.0_amd64.deb
```

### Extract, Edit in VS Code & Recompile `.deb`
```bash
dpkg-deb -R velox-files_1.5.0_amd64.deb ./velox-files-src
code ./velox-files-src

# Validate Python syntax after editing usr/bin/velox-files or usr/share/velox-files/indexer.py
python3 -m py_compile ./velox-files-src/usr/bin/velox-files ./velox-files-src/usr/share/velox-files/indexer.py
chmod 0755 ./velox-files-src/usr/bin/velox-files ./velox-files-src/usr/share/velox-files/indexer.py ./velox-files-src/DEBIAN/postinst ./velox-files-src/DEBIAN/prerm
dpkg-deb --build --root-owner-group ./velox-files-src velox-files_1.5.0_amd64.deb
```

---

## Default Keyboard Shortcuts

| Action | Default Hotkey | GTK Action |
| --- | --- | --- |
| New Folder | `Ctrl+Shift+N` | `win.new-folder` |
| Rename | `F2` | `win.rename` |
| Bulk Rename | `Shift+F2` | `win.bulk-rename` |
| Compare Selected Files | `Ctrl+Shift+C` | `win.compare-files` |
| Toggle Split View | `F3` | `win.toggle-split` |
| Toggle Hidden Files | `Ctrl+H` | `win.toggle-hidden` |
| Toggle System Files | `Ctrl+Shift+H` | `win.toggle-system` |
| KryptLock Vault & Bridge | `Ctrl+Shift+K` | `win.kryptlock-vault` |
| Keyboard Shortcut Manager | `Ctrl+K` | `win.edit-shortcuts` |
# velox-files
