import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { build } from 'esbuild';

test('Nautilus Places and About', async () => {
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
import contextlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from gi.repository import Gio, GLib

source = sys.stdin.read()
compile(source, "velox", "exec")
tree = ast.parse(source)
names = {"_refresh_places_menu", "_on_about"}
methods = [item for node in tree.body if isinstance(node, ast.ClassDef)
           for item in node.body if isinstance(item, ast.FunctionDef) and item.name in names]
module = ast.Module(body=[ast.ImportFrom(module="__future__", names=[ast.alias(name="annotations")], level=0), *methods], type_ignores=[])
scope = {"os": os, "sys": sys, "Path": Path, "Gio": Gio, "GLib": GLib}
exec(compile(ast.fix_missing_locations(module), "places", "exec"), scope)

class Window:
    _refresh_places_menu = scope["_refresh_places_menu"]
    _on_about = scope["_on_about"]
    def __init__(self):
        self.places_menu = Gio.Menu()
    def items(self):
        result = []
        for i in range(self.places_menu.get_n_items()):
            def attr(name):
                value = self.places_menu.get_item_attribute_value(i, name, None)
                return value.unpack() if value else None
            result.append((attr("label"), attr("action"), attr("target")))
        return result

class PlacesMenuTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name)
        self.config = self.home / "config"
        self.config.mkdir()
        self.bookmarks = self.config / "gtk-3.0" / "bookmarks"
        self.bookmarks.parent.mkdir()
        scope["NAUTILUS_SCRIPTS_DIRS"] = [self.home / ".local/share/nautilus/Scripts"]
        for target, attr, value in ((Path, "home", lambda: self.home),
                                    (GLib, "get_user_config_dir", lambda: str(self.config)),
                                    (GLib, "get_user_special_dir", lambda _directory: None)):
            patcher = patch.object(target, attr, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.window = Window()

    def test_standard_folders_local_bookmarks_and_refresh(self):
        media = self.home / "Media space"
        entries = [
            f"{media.as_uri()} Media",
            f"{(self.home / 'Downloads').as_uri()} Duplicate",
            "smb://server/share Remote share",
            "file://remote-host/tmp Remote file",
            "not-a-uri Invalid",
        ]
        self.bookmarks.write_text("\n".join(entries))
        self.window._refresh_places_menu()
        items = self.window.items()
        for label in ("Home", "Desktop", "Documents", "Downloads", "Music", "Pictures", "Videos", "Trash"):
            self.assertTrue(any(item[0] == label for item in items), label)
        self.assertIn(("Media", "win.open-place", str(media)), items)
        self.assertFalse(any(item[0] == "Duplicate" for item in items))
        self.assertIn(("Remote share (remote location not supported)", None, None), items)
        self.assertIn(("Remote file (remote location not supported)", None, None), items)
        self.assertIn(("Invalid Nautilus bookmark", None, None), items)
        self.bookmarks.write_text(f"{(self.home / 'New').as_uri()} New bookmark\n")
        self.window._refresh_places_menu()
        self.assertIn(("New bookmark", "win.open-place", str(self.home / "New")), self.window.items())
        self.assertFalse(any(item[0] == "Media" for item in self.window.items()))

    def test_missing_and_unreadable_bookmarks(self):
        self.window._refresh_places_menu()
        self.assertTrue(any(item[0] == "Home" for item in self.window.items()))
        self.bookmarks.mkdir()
        errors = io.StringIO()
        with contextlib.redirect_stderr(errors):
            self.window._refresh_places_menu()
        self.assertIn("Unable to read Nautilus bookmarks", errors.getvalue())
        self.assertIn(("Unable to read Nautilus bookmarks", None, None), self.window.items())

    @unittest.skipUnless(os.environ.get("VELOX_TEST_GTK") == "1", "GTK display test is optional")
    def test_about_dialog_and_header_css(self):
        import gi
        gi.require_version("Gtk", "4.0")
        gi.require_version("Gdk", "4.0")
        from gi.repository import Gdk, Gtk
        Gtk.init()
        scope["Gtk"] = Gtk
        boxes = []
        window = Mock()
        self.window._create_dialog = lambda title, _width, _height, box: (boxes.append((title, box)), window)[1]
        self.window._on_about()
        title, box = boxes[0]
        self.assertEqual(title, "About Velox Files")
        child = box.get_first_child()
        self.assertEqual(child.get_text(), "Velox-fileManager/kryptLock")
        child = child.get_next_sibling()
        self.assertEqual(child.get_text(), "Created by: RPKirchin-creator")
        child = child.get_next_sibling()
        self.assertEqual(child.get_uri(), "https://github.com/rpkirchin-creator/Velox-filemanager-kryptLock.git")
        child.get_next_sibling().emit("clicked")
        window.close.assert_called_once()
        css = next(item.value.value for item in tree.body if isinstance(item, ast.Assign)
                   and any(isinstance(target, ast.Name) and target.id == "VELOX_CSS" for target in item.targets))
        provider = Gtk.CssProvider()
        errors = []
        provider.connect("parsing-error", lambda _provider, _section, error: errors.append(str(error)))
        provider.load_from_data(css.encode())
        self.assertEqual(errors, [])
        self.assertIn("button.velox-header-action", css)
        self.assertIn("menubutton.velox-header-action > button", css)
        main_window = Gtk.Window()
        main_window.add_css_class("velox-dark")
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL)
        icon = Gtk.Image.new_from_file("public/krypt.png")
        icon.set_pixel_size(20)
        icon_button = Gtk.Button()
        icon_button.set_child(icon)
        controls = [icon_button, Gtk.Button(label="About"), Gtk.ToggleButton(label="Pause Indexer"),
                    Gtk.Button(label="Stop Indexer"), Gtk.Button(label="Light Mode"), Gtk.MenuButton(label="Places")]
        for control in controls:
            control.add_css_class("velox-header-action")
            row.append(control)
        main_window.set_child(row)
        main_window.present()
        context = GLib.MainContext.default()
        while context.pending():
            context.iteration(False)
        heights = [control.get_allocated_height() for control in controls]
        self.assertTrue(all(height > 0 for height in heights), heights)
        self.assertEqual(len(set(heights)), 1, heights)
        main_window.destroy()
        Gtk.StyleContext.remove_provider_for_display(Gdk.Display.get_default(), provider)

    @unittest.skipUnless(os.environ.get("VELOX_TEST_GTK") == "1", "GTK display test is optional")
    def test_bookmarks_refresh_when_menu_is_shown(self):
        import gi
        gi.require_version("Gtk", "4.0")
        from gi.repository import Gtk
        Gtk.init()
        self.window._refresh_places_menu()
        button = Gtk.MenuButton(label="Places")
        button.set_menu_model(self.window.places_menu)
        popover = button.get_popover()
        popover.connect("show", self.window._refresh_places_menu)
        main_window = Gtk.Window()
        main_window.set_child(button)
        main_window.present()
        context = GLib.MainContext.default()
        while context.pending():
            context.iteration(False)
        self.bookmarks.write_text(f"{(self.home / 'Media').as_uri()} Media\n")
        button.popup()
        while context.pending():
            context.iteration(False)
        self.assertIn(("Media", "win.open-place", str(self.home / "Media")), self.window.items())
        main_window.destroy()

unittest.main(argv=[sys.argv[0]])
`;
  const result = spawnSync('/usr/bin/python3', ['-c', python], {
    input: module.app,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
