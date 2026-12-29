# Contributing

## Something doesn't work

Open an issue and include:

- your version of Windows, Blender and EasyToAnimate
- what you did, what you expected and what happened
- a screenshot, if there is something to see
- the file `errors.txt` in the `DriveRecorder` folder in your user folder, if it is there. It can contain your Windows user name, so read it before you post it.

Don't upload a car model unless its license allows it. A link to the page you got it from is enough.

## Changing the code

1. Run `npm ci`, then `npm test`.
2. Keep a pull request to one change, and say how you tested it.
3. If you change the plugin, raise its version in `blender/drive_recorder/__init__.py` and `blender_manifest.toml`, and `ADDON` in `main.js`.

Your changes are shared under the same license as the project, GPL-3.0-or-later.
