# SPDX-License-Identifier: GPL-3.0-or-later
"""Rebuilds a recorded drive in the current scene as plain objects and keyframes."""
import hashlib
import json
import os

import bpy
from mathutils import Euler, Matrix, Vector

from . import look

AXES = "xyz"


def _collection(name):
    col = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(col)
    return col


def _move_to(col, objects):
    for ob in objects:
        for c in list(ob.users_collection):
            c.objects.unlink(ob)
        col.objects.link(ob)


def _import_glb(path):
    before = set(bpy.data.objects)
    selected = [o for o in bpy.context.selected_objects]
    active = bpy.context.view_layer.objects.active
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    for o in bpy.context.selected_objects:
        o.select_set(False)
    for o in selected:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active
    return new


def _drop_empty_collections(before):
    for c in list(bpy.data.collections):
        if c not in before and not c.objects and not c.children:
            bpy.data.collections.remove(c)


def _matrix(columns):
    m = Matrix([columns[i * 4:i * 4 + 4] for i in range(4)])
    m.transpose()
    return m


def _empty(col, name, kind, size):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_type = kind
    ob.empty_display_size = size
    col.objects.link(ob)
    return ob


def _curves(ob, name):
    ob.animation_data_create()
    action = bpy.data.actions.new(name)
    ob.animation_data.action = action
    return action


def _key(action, datablock, path, index, frames, values, linear):
    fc = action.fcurve_ensure_for_datablock(datablock, path, index=index)
    n = len(frames)
    fc.keyframe_points.add(n - len(fc.keyframe_points))
    co = [0.0] * (n * 2)
    co[0::2] = frames
    co[1::2] = values
    fc.keyframe_points.foreach_set("co", co)
    code = bpy.types.Keyframe.bl_rna.properties["interpolation"].enum_items["LINEAR" if linear else "BEZIER"].value
    fc.keyframe_points.foreach_set("interpolation", [code] * n)
    fc.update()


def _still(values):
    return max(values) - min(values) < 1e-6 and abs(values[0]) < 1e-6


def _place(folder, take, name, col, known, scale):
    """The scene that was driven in, in real size. It is only added once, however many drives use it."""
    path = os.path.join(folder, take["scene"])
    with open(path, "rb") as f:
        mark = col["drive_recorder_place"] = hashlib.sha1(f.read()).hexdigest()
    for c in bpy.data.collections:
        if c.get("drive_recorder_scene") == mark and c.all_objects:
            if abs(c.get("drive_recorder_scale", 1.0) / scale - 1) < 1e-4:
                c.hide_viewport = c.hide_render = False
                return
            c.hide_viewport = c.hide_render = True  # the same place in another size, from an older version
    place = bpy.data.collections.new(f"{name} Scene")
    bpy.context.scene.collection.children.link(place)
    place["drive_recorder_scene"] = mark
    place["drive_recorder_scale"] = scale
    known.add(place)
    new = _import_glb(path)
    _move_to(place, new)
    look.scan(new)
    if abs(scale - 1) > 1e-6:
        size = _empty(place, f"{name} Scene Size", "PLAIN_AXES", 1)
        size.scale = scale, scale, scale
        for ob in new:
            if ob.parent is None:
                ob.parent = size


def hide_earlier(keep):
    """Hides the cars of earlier drives, and the places they drove in. Nothing is deleted."""
    here = bpy.data.collections[keep].get("drive_recorder_place")
    for c in bpy.data.collections:
        if c.get("drive_recorder_scene") and c["drive_recorder_scene"] != here:
            c.hide_viewport = c.hide_render = True
        if c.get("drive_recorder") and c.name != keep:
            c.hide_viewport = c.hide_render = True


def bring_in(folder, scene=None, lights=True):
    """Returns the name of the new collection."""
    scene = scene or bpy.context.scene
    with open(os.path.join(folder, "drive.json"), encoding="utf-8") as f:
        take = json.load(f)
    if take.get("version") != 1:
        raise RuntimeError("This drive was made with a newer EasyToAnimate. Update the add-on.")
    originals = None
    if take["useOriginals"]:
        with open(os.path.join(folder, "originals.json"), encoding="utf-8") as f:
            originals = json.load(f)["objects"]
        gone = [o["name"] for i, o in originals.items() if i in take["attach"] and o["name"] not in bpy.data.objects]
        if gone:
            raise RuntimeError("These parts are no longer in the scene: " + ", ".join(gone[:4]))
    if bpy.context.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")

    name = take["name"]
    size = max(0.2, take["height"] * 0.25)
    col = _collection(name)
    known = set(bpy.data.collections)

    # The rig: one empty per moving part.
    placement = _empty(col, f"{name} Start", "ARROWS", size * 2)
    align = _matrix(take["align"])
    unit = 1.0  # units of this scene in a metre
    if take.get("scene"):
        pass  # it comes along, so it takes its real size: a tiny one would be cut off by the camera
    elif take.get("placement"):  # driven in a scene: use the scene's own places
        placement.matrix_world = _matrix(take["placement"])
        unit = placement.matrix_world.to_scale().x
    elif originals:
        placement.matrix_world = align.inverted()
    col["drive_recorder"] = True
    rig, world = {}, {}  # world: where each part of the rig rests, before the drive
    for n in take["nodes"]:
        ob = _empty(col, n["name"], "CIRCLE" if n["id"].startswith("wheel") else "PLAIN_AXES", size)
        ob.parent = rig[n["parent"]] if n["parent"] else placement
        ob.rotation_mode = "XYZ"
        ob.location = n["loc"]
        ob.rotation_euler = n["rot"]
        rig[n["id"]] = ob
        up = world[n["parent"]] if n["parent"] else Matrix()
        world[n["id"]] = up @ Matrix.Translation(n["loc"]) @ Euler(n["rot"], "XYZ").to_matrix().to_4x4()

    # The car.
    if originals:
        for i, node in take["attach"].items():
            src = bpy.data.objects[originals[i]["name"]]
            ob = src.copy()  # shares the mesh and materials with the original
            ob.animation_data_clear()
            for c in list(ob.constraints):
                ob.constraints.remove(c)
            col.objects.link(ob)
            ob.parent = rig[node]
            ob.parent_type = "OBJECT"
            ob.matrix_parent_inverse = world[node].inverted() @ align
            ob.matrix_basis = _matrix(originals[i]["matrix"])
            ob.hide_set(False)
            ob.hide_viewport = ob.hide_render = False
            if "drive_id" in ob:
                del ob["drive_id"]
            src.hide_set(True)
            src.hide_render = True
    else:
        new = _import_glb(os.path.join(folder, take["model"]))
        bpy.context.view_layer.update()
        places = {o: o.matrix_world.copy() for o in new}
        _move_to(col, new)
        for ob in new:
            node = take["attach"].get(str(ob.get("drive_id", "")))
            if node is None:
                continue
            ob.parent = rig[node]
            ob.matrix_parent_inverse = world[node].inverted()
            ob.matrix_basis = places[ob]
            del ob["drive_id"]
        for ob in new:
            if ob.type == "EMPTY" and not ob.children:
                bpy.data.objects.remove(ob)

    if not (take.get("ground") or take.get("placement") or originals):
        ground = look.flat_road("Drive Ground", take["tracks"]["root.lx"][0], take["tracks"]["root.ly"][0])
        col.objects.link(ground)
        ground.parent = placement
    if take.get("ground"):
        new = _import_glb(os.path.join(folder, take["ground"]))
        _move_to(col, new)
        look.pave(new)
        for ob in new:
            if ob.parent is None:
                ob.parent = placement
    if take.get("scene"):
        _place(folder, take, name, col, known, 1 / _matrix(take["placement"]).to_scale().x if take.get("placement") else 1.0)
    _drop_empty_collections(known)

    # The drive, one key on every frame of this scene.
    fps = scene.render.fps / scene.render.fps_base
    start = scene.frame_start
    rate, count = take["rate"], take["frames"]
    total = max(1, int((count - 1) / rate * fps))
    frames = [start + i for i in range(total + 1)]
    spots = [min(i / fps * rate, count - 1) for i in range(total + 1)]

    def resample(track):
        out = []
        for s in spots:
            a = min(int(s), count - 2)
            out.append(track[a] + (track[a + 1] - track[a]) * (s - a))
        return out

    camera = None
    if "cam.lx" in take["tracks"]:
        data = bpy.data.cameras.new(f"{name} Camera")
        data.sensor_fit = "VERTICAL"
        data.clip_start, data.clip_end = 0.08 * unit, 9000 * unit
        camera = bpy.data.objects.new(f"{name} Camera", data)
        camera.rotation_mode = "XYZ"
        camera.parent = placement
        col.objects.link(camera)
        fov = resample(take["tracks"]["cam.fov"])
        from math import radians, tan
        lens = [data.sensor_height / (2 * tan(radians(v) / 2)) for v in fov]
        data.animation_data_create()
        act = bpy.data.actions.new(f"{name} Camera Lens")
        data.animation_data.action = act
        _key(act, data, "lens", 0, frames, lens, False)
        if scene.camera is None:
            scene.camera = camera

    rest = {n["id"]: n for n in take["nodes"]}
    actions = {}
    for channel, track in take["tracks"].items():
        node, ch = channel.split(".")
        if ch == "fov":
            continue
        ob = camera if node == "cam" else rig[node]
        values = resample(track)
        if _still(values):
            continue
        axis = AXES.index(ch[1])
        if ch[0] == "l" and node != "cam":
            values = [v + rest[node]["loc"][axis] for v in values]
        if ob not in actions:
            actions[ob] = _curves(ob, f"{name} {ob.name}")
        _key(actions[ob], ob, "location" if ch[0] == "l" else "rotation_euler", axis, frames, values, node.startswith("wheel"))

    bpy.context.view_layer.update()
    for c in bpy.data.collections:
        if c.get("drive_recorder_scene") and take.get("scene"):
            look.open_sky(c.all_objects, placement.matrix_world @ Vector([take["tracks"][f"root.l{a}"][0] for a in AXES]))
    if lights and not originals and (take.get("scene") or not take.get("placement")):
        look.light(scene)
    scene.frame_end = max(scene.frame_end, frames[-1])
    scene.frame_set(start)
    return col.name


def world_matrix_list(ob):
    m = ob.matrix_world.transposed()
    return [v for row in m for v in row]
