import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { build } from 'esbuild';

test('generated GTK app passes selections to KryptLock', async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import { generateDebianPackageFiles } from './src/deb/debTemplates.ts';
        import { DEFAULT_DEB_CONFIG } from './src/types/deb.ts';
        export const app = generateDebianPackageFiles(DEFAULT_DEB_CONFIG).find(file => file.path.startsWith('usr/bin/')).content;
      `,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  const module = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].contents).toString('base64')}`);
  const python = String.raw`
import ast
import sys
import types
import unittest
from unittest.mock import Mock

source = sys.stdin.read()
compile(source, "velox", "exec")
tree = ast.parse(source)
names = {"_build_context_menu_model", "_selected_nodes", "_launch_kryptlock", "_on_kryptlock_encrypt", "_on_kryptlock_decrypt", "_kryptlock_error"}
methods = [item for node in tree.body if isinstance(node, ast.ClassDef)
           for item in node.body if isinstance(item, ast.FunctionDef) and item.name in names]
module = ast.Module(body=[ast.ImportFrom(module="__future__", names=[ast.alias(name="annotations")], level=0), *methods], type_ignores=[])
process = Mock()
process.poll.return_value = None
subprocess = types.SimpleNamespace(Popen=Mock(return_value=process))
glib = types.SimpleNamespace(timeout_add=Mock())
gtk = types.SimpleNamespace(
    Box=Mock(), Label=Mock(), Button=Mock(),
    LinkButton=types.SimpleNamespace(new_with_label=Mock()),
    Orientation=types.SimpleNamespace(VERTICAL=0),
    Align=types.SimpleNamespace(START=0),
)
glib.idle_add = Mock()
class Menu:
    def __init__(self):
        self.items = []
    def append(self, label, action):
        self.items.append((label, action))
    def append_submenu(self, label, menu):
        self.items.append((label, menu))
    def append_item(self, item):
        self.items.append(item)

gio = types.SimpleNamespace(Menu=Menu)
class FileNode:
    def __init__(self, path):
        self.path = path
        self.name = path.rsplit("/", 1)[-1]
        self.is_dir = True

scope = {"subprocess": subprocess, "GLib": glib, "Gtk": gtk, "Gio": gio,
         "FileNode": FileNode, "discover_nautilus_scripts": lambda: []}
exec(compile(ast.fix_missing_locations(module), "bridge", "exec"), scope)

class BridgeTests(unittest.TestCase):
    def setUp(self):
        subprocess.Popen.reset_mock(side_effect=True)
        subprocess.Popen.return_value = process
        process.poll.return_value = None
        glib.timeout_add.reset_mock()
        self.app = types.SimpleNamespace(
            _resolve_kryptlock_gui=Mock(return_value="/usr/bin/kryptlock-gui"),
            _kryptlock_error=Mock(),
            status_label=Mock(),
            context_targets=[],
        )
        self.app._launch_kryptlock = lambda *args: scope["_launch_kryptlock"](self.app, *args)
        self.folder = types.SimpleNamespace(path="/a folder", name="a folder", is_dir=True)
        self.archive = types.SimpleNamespace(path="/a file.klock", name="a file.klock", is_dir=False)

    def test_encrypt_passes_folder_and_file(self):
        self.app._selected_nodes = lambda: [self.folder, self.archive]
        scope["_on_kryptlock_encrypt"](self.app)
        subprocess.Popen.assert_called_once_with(
            ["/usr/bin/kryptlock-gui", "--pack", "--", "/a folder", "/a file.klock"],
            start_new_session=True,
        )

    def test_folder_tree_and_file_menu_offer_pack(self):
        self.app.split_mode = False
        for is_tree in (True, False):
            with self.subTest(is_tree=is_tree):
                menu = scope["_build_context_menu_model"](self.app, is_tree=is_tree)
                submenu = dict(menu.items)["KryptLock"]
                self.assertIn(("Encrypt with KryptLock (.klock)", "win.kryptlock-encrypt"), submenu.items)
        menu = scope["_build_context_menu_model"](self.app, empty_bg=True)
        self.assertNotIn(("Encrypt with KryptLock (.klock)", "win.kryptlock-encrypt"), dict(menu.items)["KryptLock"].items)

    def test_sidebar_and_file_pane_send_clicked_folders(self):
        folder = FileNode("/selected/folder")
        self.app._selected_nodes = lambda: scope["_selected_nodes"](self.app)
        self.app.context_targets = [folder]
        scope["_on_kryptlock_encrypt"](self.app)
        subprocess.Popen.assert_called_with(
            ["/usr/bin/kryptlock-gui", "--pack", "--", folder.path], start_new_session=True)
        self.app.active_pane = 0
        row = types.SimpleNamespace(get_item=lambda: folder)
        selection = types.SimpleNamespace(get_model=lambda: types.SimpleNamespace(get_item=lambda _pos: row),
                                          get_selection=lambda: object())
        self.app.pane_selections = [selection]
        iterator = types.SimpleNamespace(next=lambda: (False, 0))
        gtk.BitsetIter = types.SimpleNamespace(init_first=lambda _selection: (True, iterator, 0))
        scope["_on_kryptlock_encrypt"](self.app)
        self.assertEqual(subprocess.Popen.call_count, 2)
        subprocess.Popen.assert_called_with(
            ["/usr/bin/kryptlock-gui", "--pack", "--", folder.path], start_new_session=True)

    def test_decrypt_passes_one_archive(self):
        self.app._selected_nodes = lambda: [self.archive]
        scope["_on_kryptlock_decrypt"](self.app)
        subprocess.Popen.assert_called_once_with(
            ["/usr/bin/kryptlock-gui", "--unpack", "--", "/a file.klock"],
            start_new_session=True,
        )

    def test_invalid_selection_and_missing_gui_are_reported(self):
        self.app._selected_nodes = lambda: [self.folder]
        scope["_on_kryptlock_decrypt"](self.app)
        self.app._kryptlock_error.assert_called_once()
        subprocess.Popen.assert_not_called()
        self.app._resolve_kryptlock_gui.return_value = None
        self.assertFalse(self.app._launch_kryptlock("pack", [self.folder]))
        self.assertEqual(self.app._kryptlock_error.call_count, 2)

    def test_launch_and_early_exit_failures_are_reported(self):
        subprocess.Popen.side_effect = OSError("permission denied")
        self.assertFalse(self.app._launch_kryptlock("pack", [self.folder]))
        self.app._kryptlock_error.assert_called_once()
        subprocess.Popen.side_effect = None
        process.poll.return_value = 1
        self.assertTrue(self.app._launch_kryptlock("pack", [self.folder]))
        glib.timeout_add.call_args.args[1]()
        self.assertEqual(self.app._kryptlock_error.call_count, 2)

    def test_error_dialog_opens_install_link_and_closes(self):
        link = Mock()
        window = Mock()
        gtk.LinkButton.new_with_label = Mock(return_value=link)
        self.app._create_dialog = Mock(return_value=window)
        scope["_kryptlock_error"](self.app, "KryptLock GUI was not found.")
        url = "https://github.com/rpkirchin-creator/Linux-KryptLock/blob/main/kryptlock_1.5.0_all.deb"
        gtk.LinkButton.new_with_label.assert_called_once_with(url, "Open KryptLock download page")
        gtk.Label.assert_any_call(
            label="Open the link, download the .deb from GitHub, then install it.",
            xalign=0.0,
            wrap=True,
        )
        self.assertEqual(link.connect.call_args.args[0], "activate-link")
        self.assertFalse(link.connect.call_args.args[1](link))
        glib.idle_add.assert_called_once_with(window.close)

unittest.main(argv=[sys.argv[0]])
`;
  const result = spawnSync('python3', ['-c', python], {
    input: module.app,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
