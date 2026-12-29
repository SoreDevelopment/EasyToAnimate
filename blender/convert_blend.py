"""Turns a downloaded .blend into a GLB for the app."""
import sys

import bpy

out = sys.argv[sys.argv.index("--") + 1]
if not any(o.type == "MESH" for o in bpy.context.scene.objects):
    best = max(bpy.data.scenes, key=lambda s: sum(o.type == "MESH" for o in s.objects))
    bpy.context.window.scene = best
bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", use_visible=True, export_apply=True, export_animations=False,
                          export_current_frame=True, export_skins=False, export_morph=False, export_cameras=False, export_lights=False)
