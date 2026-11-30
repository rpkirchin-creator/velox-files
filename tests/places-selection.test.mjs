import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { build } from 'esbuild';

test('Places selects and reveals its folder in the GTK tree', {
  skip: process.env.VELOX_TEST_GTK !== '1' ? 'GTK display test is optional' : false,
}, async () => {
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
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
import gi
gi.require_version("Gtk", "4.0")
from gi.repository import Gio, GLib, GObject, Gtk

class FileNode(GObject.Object):
    def __init__(self, path, is_dir, *_args):
        super().__init__()
        self.path, self.is_dir = path, is_dir
        self.name = os.path.basename(path) or path

def scan_dir_entries(path, show_hidden=False, show_system=False, dirs_only=False, max_entries=3500):
    with os.scandir(path) as entries:
        nodes = [FileNode(entry.path, True) for entry in entries
                 if entry.is_dir(follow_symlinks=False) and (show_hidden or not entry.name.startswith("."))]
    return sorted(nodes, key=lambda node: node.name.lower())[:max_entries]

source = sys.stdin.read()
compile(source, "velox", "exec")
tree = ast.parse(source)
names = {"_schedule_async_children", "_sidebar_child_factory", "_reload_sidebar_tree",
         "_select_sidebar_place", "_on_place_clicked", "_on_sidebar_select"}
methods = [item for node in tree.body if isinstance(node, ast.ClassDef)
           for item in node.body if isinstance(item, ast.FunctionDef) and item.name in names]
module = ast.Module(body=[ast.ImportFrom(module="__future__", names=[ast.alias(name="annotations")], level=0), *methods], type_ignores=[])
scope = {"os": os, "Path": Path, "Gtk": Gtk, "Gio": Gio, "GLib": GLib, "GObject": GObject,
         "FileNode": FileNode, "scan_dir_entries": scan_dir_entries, "VIRTUAL_KERNEL_ROOTS": []}
exec(compile(ast.fix_missing_locations(module), "places", "exec"), scope)

class Pool:
    def __init__(self):
        self.jobs = []
    def submit(self, job):
        self.jobs.append(job)
    def finish(self):
        while self.jobs:
            self.jobs.pop(0)()
        context = GLib.MainContext.default()
        while context.pending():
            context.iteration(False)

class Window:
    _schedule_async_children = scope["_schedule_async_children"]
    _sidebar_child_factory = scope["_sidebar_child_factory"]
    _reload_sidebar_tree = scope["_reload_sidebar_tree"]
    _select_sidebar_place = scope["_select_sidebar_place"]
    _on_place_clicked = scope["_on_place_clicked"]
    _on_sidebar_select = scope["_on_sidebar_select"]
    def __init__(self, home):
        self.sidebar_root_path = str(home)
        self.sidebar_nav_gen = 0
        self.filter_gen = 0
        self.show_hidden = False
        self.show_system = False
        self._suppress_sidebar_nav = False
        self._tree_pool = Pool()
        self.sidebar_sel = Gtk.SingleSelection.new(None)
        self.sidebar_sel.set_autoselect(False)
        self.sidebar_sel.connect("selection-changed", self._on_sidebar_select)
        self.sidebar_list = Mock()
        self.status_label = Mock()
        self.root_toggle_btn = Mock()
        self.system_chk = Mock()
        self.system_chk.get_active.return_value = True
        self.active_pane = 0
        self.navigate_to = Mock()
        self._reload_sidebar_tree()
    def selected(self):
        row = self.sidebar_sel.get_selected_item()
        return row.get_item().path if row else None

class PlacesTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name)
        (self.home / "Desktop").mkdir()
        (self.home / "Documents").mkdir()
        (self.home / "Downloads").mkdir()
        (self.home / ".private").mkdir()
        self.scripts = self.home / ".local/share/nautilus/Scripts"
        scope["NAUTILUS_SCRIPTS_DIRS"] = [self.scripts]
        self.home_patch = patch.object(Path, "home", return_value=self.home)
        self.home_patch.start()
        self.addCleanup(self.home_patch.stop)
        self.window = Window(self.home)

    def test_home_and_places_select_without_navigating_twice(self):
        for path in (self.home, self.home / "Desktop", self.home / "Documents", self.home / "Downloads"):
            with self.subTest(path=path):
                self.window.navigate_to.reset_mock()
                self.window._on_place_clicked(str(path))
                self.assertEqual(self.window.selected(), str(path))
                self.window.navigate_to.assert_called_once_with(str(path), pane=0)
                self.window._tree_pool.finish()
                self.assertEqual(self.window.selected(), str(path))
                self.window.navigate_to.assert_called_once_with(str(path), pane=0)

    def test_hidden_nested_places_are_revealed_without_changing_filters(self):
        trash = self.home / ".local/share/Trash/files"
        for path in (self.scripts, trash):
            self.window.navigate_to.reset_mock()
            self.window._on_place_clicked(str(path))
            self.assertEqual(self.window.selected(), str(path))
            self.window._tree_pool.finish()
            self.assertEqual(self.window.selected(), str(path))
            self.window.navigate_to.assert_called_once_with(str(path), pane=0)
        self.assertFalse(self.window.show_hidden)
        root = self.window.sidebar_tree_model.get_row(0)
        children = root.get_children()
        self.assertNotIn(".private", [children.get_item(i).name for i in range(children.get_n_items())])

    def test_rapid_changes_and_root_switch_do_not_restore_old_selection(self):
        self.window._on_place_clicked(str(self.home / "Desktop"))
        self.window._on_place_clicked(str(self.home / "Documents"))
        self.window._tree_pool.finish()
        self.assertEqual(self.window.selected(), str(self.home / "Documents"))
        self.window._on_place_clicked("/")
        self.assertEqual(self.window.selected(), "/")
        self.window._on_place_clicked(str(self.home / "Downloads"))
        self.window._tree_pool.finish()
        self.assertEqual(self.window.selected(), str(self.home / "Downloads"))
        self.assertEqual(self.window.sidebar_root_path, str(self.home))

    def test_user_can_still_select_a_folder_in_the_tree(self):
        self.window._on_place_clicked(str(self.home / "Desktop"))
        self.window._tree_pool.finish()
        self.window.navigate_to.reset_mock()
        model = self.window.sidebar_tree_model
        position = next(i for i in range(model.get_n_items())
                        if model.get_row(i).get_item().path == str(self.home / "Documents"))
        self.window.sidebar_sel.set_selected(position)
        self.window.navigate_to.assert_called_once_with(str(self.home / "Documents"), pane=0)

    def test_bookmark_outside_home_switches_tree_root(self):
        with tempfile.TemporaryDirectory() as external:
            path = Path(external) / "Media"
            path.mkdir()
            self.window._on_place_clicked(str(path))
            self.assertEqual(self.window.sidebar_root_path, "/")
            self.assertEqual(self.window.selected(), str(path))
            self.window.navigate_to.assert_called_once_with(str(path), pane=0)
            self.window._tree_pool.finish()
            self.assertEqual(self.window.selected(), str(path))

    def test_missing_bookmark_reports_error_without_navigating(self):
        path = self.home / "missing"
        self.window._on_place_clicked(str(path))
        self.window.navigate_to.assert_not_called()
        self.assertIn("unavailable", self.window.status_label.set_text.call_args.args[0])

unittest.main(argv=[sys.argv[0]])
`;
  const result = spawnSync('/usr/bin/python3', ['-c', python], {
    input: module.app,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
