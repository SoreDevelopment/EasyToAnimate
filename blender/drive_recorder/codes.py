# SPDX-License-Identifier: GPL-3.0-or-later
"""Finds the drive that belongs to a code: on this computer first, then online."""
import gzip
import hashlib
import http.client
import json
import os
import shutil
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zlib

PARTS = ("drive.json", "car.glb", "scene.glb", "ground.glb")
LIMIT = 1024 ** 3  # the most a drive may take up unpacked
EXPIRED = "This code has expired. Its maker can turn it on again under History in EasyToAnimate"
DAMAGED = "This drive is damaged and can't be used"
_here = os.path.dirname(os.path.abspath(__file__))


class CodeError(Exception):
    """The text is for the person."""


def clean(typed):
    code = "".join(c for c in typed.upper() if c.isalnum())
    if not code:
        raise CodeError("Type the code from EasyToAnimate first")
    if len(code) != 8:
        raise CodeError("A code has 8 letters and numbers, like ABCD-2345")
    return code


def here(code, home):
    """The folder of the drive on this computer, or None. Second: whether the code has run out here."""
    base = os.path.join(home, "takes")
    for name in os.listdir(base) if os.path.isdir(base) else []:
        folder = os.path.join(base, name)
        try:
            with open(os.path.join(folder, "code.json"), encoding="utf-8") as f:
                info = json.load(f)
        except (OSError, ValueError):
            continue
        if info.get("code") != code or not os.path.isfile(os.path.join(folder, "drive.json")):
            continue
        expires = info.get("expires", 0)  # empty: never
        if expires is None or expires > time.time() * 1000:
            return folder, False
        return None, True
    return None, False


def service():
    try:
        with open(os.path.join(_here, "service.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


class Download(threading.Thread):
    """Gets a drive from the internet without holding up Blender. Look at done, then error or folder."""

    def __init__(self, code, expired_here):
        super().__init__(daemon=True)
        self.code, self.expired_here = code, expired_here
        self.done, self.error, self.folder, self.percent = False, "", None, 0

    def run(self):
        try:
            self.folder = self._get()
        except CodeError as e:
            self.error = str(e)
        except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException) as e:
            print("EasyToAnimate:", repr(e))
            self.error = "The drive could not be downloaded. Check your internet connection and try again"
        self.done = True

    def _ask(self, path, **headers):
        req = urllib.request.Request(service()["url"].rstrip("/") + path, headers={"User-Agent": "EasyToAnimate", **headers})
        return urllib.request.urlopen(req, timeout=60)

    def _get(self):
        with self._ask(f"/api/codes/{self.code}") as r:
            found = json.load(r)
        if found["state"] == "expired" or (found["state"] != "ok" and self.expired_here):
            raise CodeError(EXPIRED)
        if found["state"] != "ok":
            raise CodeError("There is no drive with this code. Check it for typing mistakes")
        files = [f for f in found["files"] if f["name"] in PARTS]
        total, done = sum(f["size"] for f in files), 0
        if "drive.json" not in {f["name"] for f in files} or total > LIMIT:
            raise CodeError(DAMAGED)
        folder = tempfile.mkdtemp(prefix="easytoanimate-")
        try:
            left = LIMIT
            for f in files:
                packed = os.path.join(folder, f["name"] + ".gz")
                self._fetch(f, packed, done, total)
                done += f["size"]
                left = unpack(packed, os.path.join(folder, f["name"]), left)
                os.remove(packed)
            check(folder)
            return folder
        except BaseException:
            shutil.rmtree(folder, ignore_errors=True)
            raise

    def _fetch(self, f, path, done, total):
        """A piece at a time, and on from there when the connection drops."""
        seen, at, stuck = hashlib.sha256(), 0, 0
        with open(path, "wb") as out:
            while at < f["size"]:
                try:
                    with self._ask(f"/api/codes/{self.code}/{f['name']}", Range=f"bytes={at}-") as r:
                        if r.status != 206 or not r.headers.get("Content-Range", "").startswith(f"bytes {at}-"):
                            raise CodeError(DAMAGED)
                        while piece := r.read(1 << 17):
                            out.write(piece)
                            seen.update(piece)
                            at += len(piece)
                            stuck = 0
                            self.percent = int((done + at) / total * 100)
                            if at > f["size"]:
                                raise CodeError(DAMAGED)
                except urllib.error.HTTPError as e:
                    if e.code in (404, 416):
                        raise CodeError("This drive was changed or taken down just now. Try the code again") from e
                    stuck += 1
                    if stuck > 5:
                        raise
                    time.sleep(stuck)
                except (OSError, http.client.HTTPException):
                    stuck += 1
                    if stuck > 5:
                        raise
                    time.sleep(stuck)
        if seen.hexdigest() != f["hash"]:
            raise CodeError("The drive arrived damaged. Try the code again")


def unpack(packed, path, left):
    """Returns how much room is left after it."""
    try:
        with gzip.open(packed) as a, open(path, "wb") as b:
            while piece := a.read(1 << 20):
                left -= len(piece)
                if left < 0:
                    raise CodeError(DAMAGED)
                b.write(piece)
    except (EOFError, gzip.BadGzipFile, zlib.error) as e:
        raise CodeError(DAMAGED) from e
    return left


def check(folder):
    path = os.path.join(folder, "drive.json")
    with open(path, encoding="utf-8") as f:
        take = json.load(f)
    # Made by someone else: it may only point at its own files, never at objects in this scene.
    take["useOriginals"] = False
    for key in ("model", "scene", "ground"):
        if take.get(key) and (take[key] not in PARTS or not os.path.isfile(os.path.join(folder, take[key]))):
            raise CodeError(DAMAGED)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(take, f)
