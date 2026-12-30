# SPDX-License-Identifier: GPL-3.0-or-later
"""EasyToAnimate Link: a code from the app brings its drive in here, and cars go the other way."""
import json
import os
import shutil
import subprocess
import time

import bpy

from . import codes, look, take

VERSION = "1.6.1"  # ADDON in the app
HOME = os.environ.get("DRIVE_RECORDER_HOME") or os.path.join(os.path.expanduser("~"), "DriveRecorder")
OUTBOX = os.path.join(HOME, "from-blender")
_status = {"text": "", "bad": False}


def _write_json(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(value, f)
    os.replace(tmp, path)


def _read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _say(text, bad=False):
    _status.update(text=text, bad=bad)
    for w in bpy.context.window_manager.windows:
        for a in w.screen.areas:
            if a.type == "VIEW_3D":
                a.tag_redraw()


def _show(name):
    """Turns the 3D view to the drive, which can be far from where you were looking."""
    area = bpy.context.area
    if not area or area.type != "VIEW_3D":
        return
    space, objects = area.spaces.active, bpy.data.collections[name].all_objects
    if bpy.context.scene.world and bpy.context.scene.world.get(look.MARK):
        look.view(space)
    view = space.region_3d
    space.clip_end = max(space.clip_end, 3000)
    camera = next((o for o in objects if o.type == "CAMERA"), None)
    if camera:
        space.use_local_camera = True  # leaves the scene's own camera alone
        space.camera = camera
        space.overlay.show_relationship_lines = False  # dotted lines all over the picture
        view.view_perspective = "CAMERA"
        return
    car = next((o for o in objects if o.type == "EMPTY" and o.name.startswith("Drive")), None)
    if car:
        view.view_perspective = "PERSP"
        view.view_location = car.matrix_world.translation
        view.view_distance = 14


def _bring_in(folder):
    wm = bpy.context.window_manager
    try:
        name = take.bring_in(folder, lights=wm.drive_recorder_light)
    except Exception as e:  # shown in the panel, whatever went wrong
        import traceback
        traceback.print_exc()
        _say(str(e), True)
        return False
    if wm.drive_recorder_hide:
        take.hide_earlier(name)
    if wm.drive_recorder_show:
        _show(name)
    bpy.ops.ed.undo_push(message="Bring in drive")
    _say(f"“{name}” is here. Press Space to play or stop.")
    if wm.drive_recorder_play and not bpy.app.background and not bpy.context.screen.is_animation_playing:
        bpy.context.scene.sync_mode = "FRAME_DROP"  # real speed, also when this computer can't draw every frame
        bpy.ops.screen.animation_play()
    return True


def _tick():
    """Tells the app that Blender is open."""
    try:
        _write_json(os.path.join(HOME, "blender.json"), {"exe": bpy.app.binary_path, "time": time.time(), "addon": VERSION})
    except OSError:
        pass
    _look_for_update()
    return 1.0


SOLID = {"MESH", "CURVE", "SURFACE", "FONT", "META"}


def _car_parts(context):
    out, todo = [], list(context.selected_objects)
    seen = set()
    while todo:
        ob = todo.pop()
        if ob in seen:
            continue
        seen.add(ob)
        todo.extend(ob.children)
        if ob.type in SOLID and ob.visible_get():
            out.append(ob)
    return out


def _scene_parts(context, car):
    """Everything else you can see, except cars from earlier drives."""
    skip = set(car)
    for c in bpy.data.collections:
        if c.get("drive_recorder"):
            skip.update(c.all_objects)
    return [o for o in context.view_layer.objects
            if o.type in SOLID and o not in skip and o.visible_get() and not o.hide_render
            and max(o.dimensions) > 1e-4 and o.display_type not in {"WIRE", "BOUNDS"}]


def _export(context, parts, path, ids=False):
    """Writes the parts to a GLB. Returns what they were, and leaves the selection as it was."""
    os.makedirs(OUTBOX, exist_ok=True)
    selected = list(context.selected_objects)
    active = context.view_layer.objects.active
    objects = {}
    try:
        for o in selected:
            o.select_set(False)
        for i, ob in enumerate(parts):
            if ids:
                ob["drive_id"] = f"b{i}"
                objects[f"b{i}"] = {"name": ob.name, "matrix": take.world_matrix_list(ob)}
            ob.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=path, export_format="GLB", use_selection=True, export_extras=ids, export_apply=True,
            export_animations=False, export_current_frame=True, export_skins=False, export_morph=False,
            export_cameras=False, export_lights=False)
    finally:
        for ob in parts:
            ob.select_set(False)
            if "drive_id" in ob:
                del ob["drive_id"]
        for o in selected:
            o.select_set(True)
        context.view_layer.objects.active = active
    return objects


def _app():
    app = _read_json(os.path.join(HOME, "app.json"))
    return app if app and os.path.exists(app["exe"]) else None


def _scene_name():
    return os.path.splitext(os.path.basename(bpy.data.filepath))[0] or "Blender scene"


class DRIVE_OT_send(bpy.types.Operator):
    bl_idname = "drive_recorder.send"
    bl_label = "Drive this car"
    bl_description = "Open the selected car in the EasyToAnimate app"

    @classmethod
    def poll(cls, context):
        return context.mode == "OBJECT" and bool(context.selected_objects)

    def execute(self, context):
        app = _app()
        if not app:
            self.report({"ERROR"}, "Open the EasyToAnimate app once, then try again")
            return {"CANCELLED"}
        car = _car_parts(context)
        if not car:
            self.report({"ERROR"}, "Select the car first")
            return {"CANCELLED"}
        path = os.path.join(OUTBOX, "car.glb")
        objects = _export(context, car, path, ids=True)
        top = context.selected_objects[0]
        while top.parent:
            top = top.parent
        _write_json(os.path.join(OUTBOX, "car.json"), {"name": top.name, "objects": objects})
        args = [app["exe"], *app.get("args", []), f"--car={path}"]
        rest = _scene_parts(context, car) if context.window_manager.drive_recorder_scene else []
        if rest:
            path = os.path.join(OUTBOX, "scene.glb")
            _export(context, rest, path)
            _write_json(os.path.join(OUTBOX, "scene.json"), {"name": _scene_name()})
            args.append(f"--scene={path}")
        subprocess.Popen(args)
        _say("Sent to EasyToAnimate. Drive it there, then press Get code and type the code here.")
        return {"FINISHED"}


class DRIVE_OT_scene(bpy.types.Operator):
    bl_idname = "drive_recorder.scene"
    bl_label = "Use this scene only"
    bl_description = "Open what you see here as the place to drive in, for a car you bring into the app yourself"

    @classmethod
    def poll(cls, context):
        return context.mode == "OBJECT"

    def execute(self, context):
        app = _app()
        if not app:
            self.report({"ERROR"}, "Open the EasyToAnimate app once, then try again")
            return {"CANCELLED"}
        parts = _scene_parts(context, [])
        if not parts:
            self.report({"ERROR"}, "There is nothing to see in this scene")
            return {"CANCELLED"}
        path = os.path.join(OUTBOX, "scene.glb")
        _export(context, parts, path)
        _write_json(os.path.join(OUTBOX, "scene.json"), {"name": _scene_name()})
        subprocess.Popen([app["exe"], *app.get("args", []), f"--scene={path}"])
        _say("The scene is in EasyToAnimate. Bring in a car there and drive.")
        return {"FINISHED"}


class DRIVE_OT_bring(bpy.types.Operator):
    bl_idname = "drive_recorder.bring"
    bl_label = "Bring in the drive"
    bl_description = "Add the drive that belongs to this code to the scene, with its animation"

    @classmethod
    def poll(cls, context):
        return _get["job"] is None

    def execute(self, context):
        wm = context.window_manager
        try:
            code = codes.clean(wm.drive_recorder_code)
            folder, expired = codes.here(code, HOME)
            if not folder:
                if not codes.service():
                    raise codes.CodeError(codes.EXPIRED if expired else "There is no drive with this code on this computer. Check it for typing mistakes")
                if not bpy.app.online_access:
                    raise codes.CodeError("Blender is not allowed online. Turn on Allow Online Access in Preferences, System")
        except codes.CodeError as e:
            _say(str(e), True)
            self.report({"ERROR"}, str(e))
            return {"CANCELLED"}
        if folder:
            if not _bring_in(folder):
                self.report({"ERROR"}, _status["text"])
                return {"CANCELLED"}
            wm.drive_recorder_code = ""
            return {"FINISHED"}
        _get["job"] = codes.Download(code, expired)
        _get["job"].start()
        _say("Looking for the drive online")
        bpy.app.timers.register(_watch, first_interval=0.2, persistent=True)
        return {"FINISHED"}


_get = {"job": None}


def _watch():
    """Follows a download, and brings the drive in when it is here."""
    job, wm = _get["job"], bpy.context.window_manager
    if job is None:
        return None
    if not job.done:
        _say(f"Downloading the drive: {job.percent}%" if job.percent else "Looking for the drive online")
        return 0.2
    if _busy():  # wait for a render to end
        return 1.0
    _get["job"] = None
    if job.error:
        _say(job.error, True)
        return None
    try:
        w = wm.windows[0]
        area = next((a for a in w.screen.areas if a.type == "VIEW_3D"), w.screen.areas[0])
        with bpy.context.temp_override(window=w, screen=w.screen, area=area):
            if _bring_in(job.folder):
                wm.drive_recorder_code = ""
    finally:
        shutil.rmtree(job.folder, ignore_errors=True)
    return None


def _busy():
    return any(bpy.app.is_job_running(j) for j in ("RENDER", "OBJECT_BAKE"))


class DRIVE_OT_open(bpy.types.Operator):
    bl_idname = "drive_recorder.open"
    bl_label = "Open EasyToAnimate"
    bl_description = "Start the app, or bring its window to the front"

    def execute(self, context):
        app = _app()
        if not app:
            self.report({"ERROR"}, "Install EasyToAnimate and open it once, then try again")
            return {"CANCELLED"}
        subprocess.Popen([app["exe"], *app.get("args", [])])
        return {"FINISHED"}


_new = {"version": None}


def _look_for_update():
    """The app leaves its plugin in the shared folder. A newer one is offered in the panel."""
    p = _read_json(os.path.join(HOME, "plugin.json"))
    number = lambda v: tuple(int(n) for n in v.split("."))  # noqa: E731
    try:
        _new["version"] = p["version"] if p and number(p["version"]) > number(VERSION) else None
    except (KeyError, TypeError, ValueError):
        _new["version"] = None


def _update():
    # From a timer, not from the button: installing removes the button while it is being pressed.
    try:
        window = bpy.context.window_manager.windows[0]
        with bpy.context.temp_override(window=window, screen=window.screen):
            bpy.ops.extensions.package_install_files(
                filepath=os.path.join(HOME, "EasyToAnimate Link.zip"), repo="user_default", enable_on_install=True)
    except Exception as e:  # shown in the panel
        _say(f"The update did not work. {e}", True)
    return None


class DRIVE_OT_update(bpy.types.Operator):
    bl_idname = "drive_recorder.update"
    bl_label = "Update this plugin"
    bl_description = "Put in the version that came with the EasyToAnimate app"

    def execute(self, context):
        bpy.app.timers.register(_update, first_interval=0.1)
        return {"FINISHED"}


class DRIVE_PT_panel(bpy.types.Panel):
    bl_label = "EasyToAnimate"
    bl_idname = "DRIVE_PT_panel"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Drive"

    def draw(self, context):
        col = self.layout.column()
        if _new["version"]:
            col.operator("drive_recorder.update", icon="FILE_REFRESH")
        if _app() or codes.service():
            col.label(text="Code of the drive")
            row = col.row()
            row.scale_y = 1.3
            row.prop(context.window_manager, "drive_recorder_code", text="", icon="KEYINGSET")
            row = col.row()
            row.scale_y = 1.3
            row.operator("drive_recorder.bring", icon="IMPORT")
        else:
            col.label(text="App not found", icon="UNLINKED")
            col.label(text="Open EasyToAnimate once")
        if _status["text"]:
            words, line = _status["text"].split(), ""
            box = col.box().column(align=True)
            box.alert = _status["bad"]
            for w in words:
                if len(line) + len(w) > 32:
                    box.label(text=line)
                    line = ""
                line += w + " "
            box.label(text=line)
        if _app():
            col.operator("drive_recorder.open", icon="WINDOW")


class Sub:
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Drive"
    bl_parent_id = "DRIVE_PT_panel"


class DRIVE_PT_options(Sub, bpy.types.Panel):
    bl_label = "When a drive comes in"
    bl_idname = "DRIVE_PT_options"
    bl_options = {"DEFAULT_CLOSED"}

    def draw(self, context):
        wm = context.window_manager
        col = self.layout.column()
        col.prop(wm, "drive_recorder_play")
        col.prop(wm, "drive_recorder_show")
        col.prop(wm, "drive_recorder_hide")
        col.prop(wm, "drive_recorder_light")


class DRIVE_PT_send(Sub, bpy.types.Panel):
    bl_label = "Drive a car from this scene"
    bl_idname = "DRIVE_PT_send"

    def draw(self, context):
        col = self.layout.column()
        big = col.column()
        big.scale_y = 1.4
        big.operator("drive_recorder.send", icon="PLAY")
        if not context.selected_objects:
            col.label(text="Select your car first")
        col.prop(context.window_manager, "drive_recorder_scene")
        col.operator("drive_recorder.scene", icon="WORLD")


CLASSES = (DRIVE_OT_send, DRIVE_OT_scene, DRIVE_OT_bring, DRIVE_OT_open, DRIVE_OT_update, DRIVE_PT_panel, DRIVE_PT_send, DRIVE_PT_options)


def register():
    for c in CLASSES:
        bpy.utils.register_class(c)
    bpy.types.WindowManager.drive_recorder_code = bpy.props.StringProperty(
        name="Code", description="The code that EasyToAnimate gave you for this drive", options={"SKIP_SAVE"})
    bpy.types.WindowManager.drive_recorder_scene = bpy.props.BoolProperty(
        name="Drive in this scene", default=True,
        description="Take everything else you can see along, so you know where to drive")
    bpy.types.WindowManager.drive_recorder_play = bpy.props.BoolProperty(
        name="Play when it arrives", default=True, description="Start playing as soon as a drive comes in")
    bpy.types.WindowManager.drive_recorder_show = bpy.props.BoolProperty(
        name="Look at the new drive", default=True, description="Turn the 3D view to a drive as it comes in")
    bpy.types.WindowManager.drive_recorder_hide = bpy.props.BoolProperty(
        name="Hide earlier drives", default=True, description="Show only the newest drive. The earlier ones are hidden, not deleted")
    bpy.types.WindowManager.drive_recorder_light = bpy.props.BoolProperty(
        name="Light and colors of the app", default=True,
        description="Light the scene as in EasyToAnimate. A scene that has a sun or a sky picture already keeps its own light")
    if not bpy.app.background:
        bpy.app.timers.register(_tick, first_interval=1.0, persistent=True)


def unregister():
    if bpy.app.timers.is_registered(_watch):
        bpy.app.timers.unregister(_watch)
    if bpy.app.timers.is_registered(_tick):
        bpy.app.timers.unregister(_tick)
    for p in ("code", "scene", "play", "show", "hide", "light"):
        delattr(bpy.types.WindowManager, f"drive_recorder_{p}")
    for c in reversed(CLASSES):
        bpy.utils.unregister_class(c)
