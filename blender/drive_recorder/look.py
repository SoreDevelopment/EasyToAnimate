# SPDX-License-Identifier: GPL-3.0-or-later
"""Makes a drive look in Blender as it does in the app: the same light, reflections, colours and road."""
import os
import re

import bpy
from mathutils import Vector

SKY = (0.57, 0.70, 0.80)  # the app's sky, as light
SUN = (1.0, 0.905, 0.76)
MARK = "drive_recorder_look"
VIEW = "ACES 1.3"


def _node(tree, kind, x=0, y=0, **values):
    n = tree.nodes.new(kind)
    n.location = x, y
    for k, v in values.items():
        setattr(n, k, v)
    return n


def lit(scene):
    """Whether somebody lit this scene already. Then it keeps its own light."""
    if scene.world and scene.world.get(MARK):
        return False
    if any(o.type == "LIGHT" and o.data.type == "SUN" and not o.get(MARK) and not o.hide_render for o in scene.objects):
        return True
    tree = scene.world and scene.world.node_tree
    return bool(tree) and any(n.type.startswith("TEX_") for n in tree.nodes)


def _world():
    for w in bpy.data.worlds:
        if w.get(MARK):
            return w
    w = bpy.data.worlds.new("EasyToAnimate Light")
    w[MARK] = True
    w.use_nodes = True
    t = w.node_tree
    t.nodes.clear()
    image = bpy.data.images.load(os.path.join(os.path.dirname(__file__), "room.hdr"))
    image.name = "EasyToAnimate Reflections"
    image.pack()
    room = _node(t, "ShaderNodeTexEnvironment", -500, 100, image=image)
    light = _node(t, "ShaderNodeBackground", -200, 100)
    light.inputs["Strength"].default_value = 0.55
    t.links.new(room.outputs["Color"], light.inputs["Color"])
    sky = _node(t, "ShaderNodeBackground", -200, -60)
    sky.inputs["Color"].default_value = (*SKY, 1)
    path = _node(t, "ShaderNodeLightPath", -200, 420)
    mix = _node(t, "ShaderNodeMixShader", 50, 100)
    t.links.new(path.outputs["Is Camera Ray"], mix.inputs[0])
    t.links.new(light.outputs[0], mix.inputs[1])
    t.links.new(sky.outputs[0], mix.inputs[2])
    t.links.new(mix.outputs[0], _node(t, "ShaderNodeOutputWorld", 250, 100).inputs["Surface"])
    if hasattr(w, "sun_threshold"):
        w.sun_threshold = 0  # the sun is a light of its own
    return w


def light(scene):
    """Sun, reflections and colours of the app. Leaves a scene that has its own light alone."""
    if lit(scene):
        return False
    old = scene.world
    scene.world = _world()
    if old and not old.get(MARK):
        old.use_fake_user = True  # stays in the file
    if not any(o.get(MARK) for o in scene.objects):
        data = bpy.data.lights.new("EasyToAnimate Sun", "SUN")
        data.energy, data.color, data.angle = 2.6, SUN, 0.009
        sun = bpy.data.objects.new("EasyToAnimate Sun", data)
        sun[MARK] = True
        sun.location = -9, -7, 18
        sun.rotation_euler = Vector((9, 7, -18)).to_track_quat("-Z", "Y").to_euler()
        scene.collection.objects.link(sun)
    view = scene.view_settings
    if view.view_transform == "AgX" and view.look == "None" and not view.exposure:
        try:
            view.view_transform = VIEW
            view.exposure = 0.75  # with it, the colors measure the same as in the app
        except TypeError:
            pass  # a Blender without it
    return True


def _asphalt():
    m = bpy.data.materials.get("EasyToAnimate Road")
    if m and m.get(MARK):
        return m
    import numpy as np
    s = 1024
    rng = np.random.default_rng(7)
    grey = np.empty((s, s, 3), np.float32)
    grey[:] = (0x7D / 255, 0x81 / 255, 0x83 / 255)
    grey += (rng.random((s, s, 1), np.float32) - 0.5) * 22 / 255

    def paint(y0, y1, x0, x1, color, a):
        grey[y0:y1, x0:x1] = grey[y0:y1, x0:x1] * (1 - a) + np.array(color, np.float32) / 255 * a

    for p in (0, s // 2):
        for a, b in ((p - 1, p + 2), (s - 1, s)) if not p else ((p - 1, p + 2),):
            paint(max(0, a), b, 0, s, (52, 56, 58), 0.55)
            paint(0, s, max(0, a), b, (52, 56, 58), 0.55)
    q = s // 4
    paint(s - q - 38, s - q + 38, q - 3, q + 3, (244, 244, 238), 0.85)
    paint(s - q - 3, s - q + 3, q - 38, q + 38, (244, 244, 238), 0.85)
    px = np.ones((s, s, 4), np.float32)
    px[..., :3] = grey.clip(0, 1)
    image = bpy.data.images.new("EasyToAnimate Road", s, s)
    image.pixels.foreach_set(px.ravel())
    image.update()
    image.pack()
    m = bpy.data.materials.new("EasyToAnimate Road")
    m[MARK] = True
    m.use_nodes = True
    t = m.node_tree
    bsdf = next(n for n in t.nodes if n.type == "BSDF_PRINCIPLED")
    out = next(n for n in t.nodes if n.type == "OUTPUT_MATERIAL")
    bsdf.inputs["Roughness"].default_value = 0.95
    t.links.new(_node(t, "ShaderNodeTexImage", -400, 200, image=image).outputs["Color"], bsdf.inputs["Base Color"])
    # The far end fades into the sky, as in the app.
    far = _node(t, "ShaderNodeMapRange", 0, 420)
    far.inputs["From Min"].default_value, far.inputs["From Max"].default_value = 90, 420
    t.links.new(_node(t, "ShaderNodeCameraData", -200, 420).outputs["View Distance"], far.inputs["Value"])
    haze = _node(t, "ShaderNodeEmission", 0, -300)
    haze.inputs["Color"].default_value = (*SKY, 1)
    mix = _node(t, "ShaderNodeMixShader", 300, 300)
    t.links.new(far.outputs["Result"], mix.inputs[0])
    t.links.new(bsdf.outputs[0], mix.inputs[1])
    t.links.new(haze.outputs[0], mix.inputs[2])
    t.links.new(mix.outputs[0], out.inputs["Surface"])
    return m


def pave(objects):
    """The app's asphalt on the ground of a drive over the hills."""
    for ob in objects:
        if ob.type == "MESH" and ob.data.materials and ob.data.materials[0] and ob.data.materials[0].name.startswith("Drive Ground"):
            ob.data.materials[0] = _asphalt()


def flat_road(name, x, y):
    """The flat lot of the app, which is not in the drive's files."""
    x, y, r = round(x / 20) * 20, round(y / 20) * 20, 1200
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(x - r, y - r, 0), (x + r, y - r, 0), (x + r, y + r, 0), (x - r, y + r, 0)], [], [(0, 1, 2, 3)])
    uv = mesh.uv_layers.new(name="UVMap")
    n = r / 20
    for i, spot in enumerate(((-n, -n), (n, -n), (n, n), (-n, n))):
        uv.data[i].uv = spot
    mesh.materials.append(_asphalt())
    return bpy.data.objects.new(name, mesh)


def scan(objects):
    """A place made from photos has its light in the pictures: light it evenly, as the app does."""
    meshes = [o for o in objects if o.type == "MESH"]
    mats = {m for o in meshes for m in o.data.materials if m}
    if not mats or len(mats) > 16 or sum(len(o.data.polygons) for o in meshes) / len(mats) <= 60000:
        return False
    found = []
    for m in mats:
        bsdf = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None) if m.node_tree else None
        if not bsdf or bsdf.inputs["Normal"].is_linked or not bsdf.inputs["Base Color"].is_linked:
            return False
        found.append((m.node_tree, bsdf))
    for t, bsdf in found:
        bsdf.inputs["Roughness"].default_value = 1
        for k in ("Roughness", "Metallic"):
            for link in list(bsdf.inputs[k].links):
                t.links.remove(link)
        bsdf.inputs["Roughness"].default_value, bsdf.inputs["Metallic"].default_value = 1, 0
        color = bsdf.inputs["Base Color"].links[0].from_socket
        dark = _node(t, "ShaderNodeVectorMath", -200, 300, operation="SCALE")
        dark.inputs["Scale"].default_value = 0.78
        t.links.new(color, dark.inputs[0])
        t.links.new(dark.outputs[0], bsdf.inputs["Base Color"])
        up = _node(t, "ShaderNodeMix", -200, -300, data_type="VECTOR")
        up.inputs[0].default_value = 0.85
        up.inputs[5].default_value = 0, 0, 1
        t.links.new(_node(t, "ShaderNodeNewGeometry", -400, -300).outputs["Normal"], up.inputs[4])
        t.links.new(up.outputs[1], bsdf.inputs["Normal"])
    for o in meshes:
        o.visible_shadow = False
    return True


def open_sky(objects, spot):
    """The sun shines through a sky that is part of the place: a dome or box around everything."""
    for o in objects:
        if o.type != "MESH":
            continue
        names = " ".join([o.name] + [m.name for m in o.data.materials if m])
        box = [o.matrix_world @ Vector(c) for c in o.bound_box]
        around = all(min(c[i] for c in box) < spot[i] < max(c[i] for c in box) for i in (0, 1)) and max(c.z for c in box) > spot.z + 100
        if around or re.search(r"sky|clouds?\b|\bdome|backdrop|horizon", names, re.I):
            o.visible_shadow = False


def view(space):
    """Shows the drive with its light in this 3D view."""
    s = space.shading
    if s.type != "RENDERED":
        s.type = "MATERIAL"
    s.use_scene_lights = s.use_scene_world = True
