import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { build } from 'esbuild';

test('native bulk rename and undo', async () => {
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
import re
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import Mock
from gi.repository import Gio, GLib

source = sys.stdin.read()
compile(source, "velox", "exec")
tree = ast.parse(source)
names = {"_on_bulk_rename", "_apply_bulk_rename", "_on_undo_bulk_rename"}
methods = [item for node in tree.body if isinstance(node, ast.ClassDef)
           for item in node.body if isinstance(item, ast.FunctionDef) and item.name in names]
help_text = next(item for item in tree.body if isinstance(item, ast.Assign)
                 and any(isinstance(target, ast.Name) and target.id == "BULK_RENAME_HELP" for target in item.targets))
module = ast.Module(body=[ast.ImportFrom(module="__future__", names=[ast.alias(name="annotations")], level=0), help_text, *methods], type_ignores=[])
scope = {"os": os, "re": re, "Gio": Gio, "GLib": GLib}
exec(compile(ast.fix_missing_locations(module), "bulk rename", "exec"), scope)

class Form:
    _apply_bulk_rename = scope["_apply_bulk_rename"]
    _on_undo_bulk_rename = scope["_on_undo_bulk_rename"]
    def __init__(self):
        self.bulk_rename_undo = []
        self.bulk_undo_btn = Mock()
        self.status_label = Mock()
        self._refresh_all = Mock()
        self._show_bulk_rename_error = Mock()

def node(path):
    return types.SimpleNamespace(path=str(path), name=path.name, is_dir=path.is_dir())

class RenameTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.a = self.root / "a.txt"
        self.b = self.root / "b.txt"
        self.a.write_text("A")
        self.b.write_text("B")
        self.form = Form()
        scope["Gio"] = Gio

    def test_apply_and_undo_multiple_files_and_symlink(self):
        link = self.root / "link"
        link.symlink_to(self.a)
        count, error = self.form._apply_bulk_rename([(node(self.a), "a_001.txt"), (node(self.b), "b_002.txt"), (node(link), "newlink")])
        self.assertEqual((count, error), (3, None))
        self.assertEqual((self.root / "a_001.txt").read_text(), "A")
        self.assertTrue((self.root / "newlink").is_symlink())
        self.form._on_undo_bulk_rename()
        self.assertEqual(self.a.read_text(), "A")
        self.assertEqual(self.b.read_text(), "B")
        self.assertTrue(link.is_symlink())
        self.assertEqual(self.form.bulk_rename_undo, [])
        self.form.bulk_undo_btn.set_sensitive.assert_called_with(False)

    def test_no_change_invalid_names_and_conflicts_do_not_rename(self):
        for pairs, text in [
            ([(node(self.a), "a.txt")], "No names would change"),
            ([(node(self.a), "../escape")], "Invalid filename"),
            ([(node(self.a), "b.txt")], "Destination already exists"),
            ([(node(self.a), "same"), (node(self.b), "same")], "duplicated"),
        ]:
            with self.subTest(pairs=pairs):
                count, error = self.form._apply_bulk_rename(pairs)
                self.assertEqual(count, 0)
                self.assertIn(text, error)
                self.assertEqual(self.a.read_text(), "A")
                self.assertEqual(self.b.read_text(), "B")
        dangling = self.root / "dangling"
        dangling.symlink_to(self.root / "missing")
        self.assertIn("already exists", self.form._apply_bulk_rename([(node(self.a), "dangling")])[1])

    def test_undo_refuses_occupied_original_or_changed_item(self):
        self.form._apply_bulk_rename([(node(self.a), "renamed")])
        self.a.write_text("new file")
        self.form._on_undo_bulk_rename()
        self.assertEqual(self.a.read_text(), "new file")
        self.assertEqual((self.root / "renamed").read_text(), "A")
        self.assertIn("Original name is already in use", self.form._show_bulk_rename_error.call_args.args[0])
        self.a.unlink()
        replacement = self.root / "replacement"
        replacement.write_text("replacement")
        os.replace(replacement, self.root / "renamed")
        self.form._on_undo_bulk_rename()
        self.assertIn("has changed", self.form._show_bulk_rename_error.call_args.args[0])
        self.assertEqual((self.root / "renamed").read_text(), "replacement")
        self.assertEqual(len(self.form.bulk_rename_undo), 1)

    def test_partial_failure_can_be_undone(self):
        real_new = Gio.File.new_for_path
        class FailMove:
            def move(self, *_args):
                raise OSError("permission denied")
        scope["Gio"] = types.SimpleNamespace(File=types.SimpleNamespace(
            new_for_path=lambda path: FailMove() if path == str(self.b) else real_new(path)), FileCopyFlags=Gio.FileCopyFlags)
        count, error = self.form._apply_bulk_rename([(node(self.a), "renamed-a"), (node(self.b), "renamed-b")])
        self.assertEqual(count, 1)
        self.assertIn("permission denied", error)
        self.assertEqual(len(self.form.bulk_rename_undo), 1)
        scope["Gio"] = Gio
        self.form._on_undo_bulk_rename()
        self.assertEqual(self.a.read_text(), "A")
        self.assertEqual(self.b.read_text(), "B")

    def test_target_created_after_check_is_not_overwritten(self):
        real_new = Gio.File.new_for_path
        target = self.root / "target"
        source = self.a
        class RaceMove:
            def move(self, destination, *args):
                target.write_text("external")
                return real_new(str(source)).move(destination, *args)
        scope["Gio"] = types.SimpleNamespace(File=types.SimpleNamespace(
            new_for_path=lambda path: RaceMove() if path == str(self.a) else real_new(path)), FileCopyFlags=Gio.FileCopyFlags)
        count, error = self.form._apply_bulk_rename([(node(self.a), "target")])
        self.assertEqual(count, 0)
        self.assertIn("stopped", error)
        self.assertEqual(target.read_text(), "external")
        self.assertEqual(self.a.read_text(), "A")

    def test_partial_undo_keeps_remaining_history(self):
        self.form._apply_bulk_rename([(node(self.a), "renamed-a"), (node(self.b), "renamed-b")])
        real_new = Gio.File.new_for_path
        class FailMove:
            def move(self, *_args):
                raise OSError("permission denied")
        scope["Gio"] = types.SimpleNamespace(File=types.SimpleNamespace(
            new_for_path=lambda path: FailMove() if path == str(self.root / "renamed-a") else real_new(path)), FileCopyFlags=Gio.FileCopyFlags)
        self.form._on_undo_bulk_rename()
        self.assertEqual(self.b.read_text(), "B")
        self.assertEqual((self.root / "renamed-a").read_text(), "A")
        self.assertEqual(len(self.form.bulk_rename_undo), 1)
        self.assertIn("Undo stopped after 1", self.form._show_bulk_rename_error.call_args.args[0])
        scope["Gio"] = Gio
        self.form._on_undo_bulk_rename()
        self.assertEqual(self.a.read_text(), "A")

    @unittest.skipUnless(os.environ.get("VELOX_TEST_GTK") == "1", "GTK display test is optional")
    def test_dialog_reports_noop_regex_error_and_applies_rule(self):
        import gi
        gi.require_version("Gtk", "4.0")
        from gi.repository import Gtk
        Gtk.init()
        scope["Gtk"] = Gtk
        self.form.context_targets = []
        self.form._selected_nodes = lambda: [node(self.a), node(self.b)]
        window = Mock()
        captured = []
        self.form._create_dialog = lambda _title, _width, _height, root: (captured.append(root), window)[1]
        scope["_on_bulk_rename"](self.form)
        root = captured[0]
        children = []
        child = root.get_first_child()
        while child:
            children.append(child)
            child = child.get_next_sibling()
        find, replace = children[1:3]
        regex = children[3]
        message = children[4]
        footer = children[-1]
        apply_button = footer.get_last_child()
        self.assertEqual(footer.get_first_child().get_label(), "Cancel")
        self.assertTrue(apply_button.get_tooltip_text())
        self.assertIn("No names would change", message.get_text())
        apply_button.emit("clicked")
        self.assertEqual(self.a.read_text(), "A")
        window.close.assert_not_called()
        find.set_text("[")
        regex.set_active(True)
        self.assertIn("Invalid regular expression", message.get_text())
        apply_button.emit("clicked")
        window.close.assert_not_called()
        regex.set_active(False)
        find.set_text("")
        mode = children[0]
        mode.set_selected(2)
        find.set_text("new_")
        apply_button.emit("clicked")
        self.assertEqual((self.root / "new_a.txt").read_text(), "A")
        self.assertEqual((self.root / "new_b.txt").read_text(), "B")
        window.close.assert_called_once()
        self.form._on_undo_bulk_rename()
        self.assertEqual(self.a.read_text(), "A")
        self.assertEqual(self.b.read_text(), "B")

    def test_main_buttons_explain_their_actions(self):
        constructors = [
            item for item in ast.walk(tree)
            if isinstance(item, ast.Call) and isinstance(item.func, ast.Attribute)
            and item.func.attr in {"Button", "ToggleButton", "CheckButton"}
        ]
        buttons = {}
        for item in constructors:
            keywords = {kw.arg: kw.value for kw in item.keywords}
            label = keywords.get("label")
            if isinstance(label, ast.Constant):
                buttons.setdefault(label.value, []).append(keywords.get("tooltip_text"))
        for label in ("Go", "Show Hidden (Ctrl+H)", "System Files", "Hover Preview", "Split (F3)",
                      "Bulk Rename", "Undo Rename", "Compare", "KryptLock", "Shortcuts"):
            self.assertTrue(any(value is not None for value in buttons[label]), label)
        self.assertNotIn("How to", buttons)
        go = next(value.value for value in buttons["Go"] if isinstance(value, ast.Constant))
        self.assertIn("folder", go)
        self.assertIn("does not rename", go)
        self.assertIn("hold Ctrl", scope["BULK_RENAME_HELP"])
        self.assertIn("Apply Bulk Rename", scope["BULK_RENAME_HELP"])
        self.assertIn("Undo Rename", scope["BULK_RENAME_HELP"])

unittest.main(argv=[sys.argv[0]])
`;
  const result = spawnSync('/usr/bin/python3', ['-c', python], {
    input: module.app,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
