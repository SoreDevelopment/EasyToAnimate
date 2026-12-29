"""Installs the plugin into this Blender and writes down how it went, because a launcher in between can swallow the output."""
import json
import re
import sys

import bpy

package, out = sys.argv[sys.argv.index("--") + 1:][:2]
result = {"ok": False, "error": ""}
try:
    if bpy.app.version < (5, 1, 0):
        raise RuntimeError(f"It needs Blender 5.1 or newer, and this is {bpy.app.version_string}.")
    if "FINISHED" not in bpy.ops.extensions.package_install_files(filepath=package, repo="user_default", enable_on_install=True):
        raise RuntimeError("Blender stopped the installation.")
    if not any(a.module.endswith(".drive_recorder") for a in bpy.context.preferences.addons):
        raise RuntimeError("Blender copied the plugin but could not turn it on.")
    bpy.ops.wm.save_userpref()
    result["ok"] = True
except Exception as e:  # the app shows it, whatever it is
    result["error"] = re.sub(r"\s+", " ", re.sub(r"^Error: ", "", str(e).strip()))[:300]
with open(out, "w", encoding="utf-8") as f:
    json.dump(result, f)
