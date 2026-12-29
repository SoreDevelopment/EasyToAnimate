# EasyToAnimate

**Drive your car with a controller, and get it back in Blender as an animation.**

Bring a car model into the app, drive it around, and type a short code in Blender. The car arrives with its drive: the wheels turn and steer, the body leans, and the chase camera comes along if you want it.

![Driving the sample car in EasyToAnimate](docs/drive.png)

## Install

You need Windows 10 or 11 (64-bit) and Blender 5.1 or newer.

1. **[Download EasyToAnimate-Setup.exe](https://github.com/SoreDevelopment/EasyToAnimate/releases/latest/download/EasyToAnimate-Setup.exe)** and double-click it. There is nothing to choose: it installs, adds a shortcut to your desktop and opens the app.
2. Windows may show a blue "Windows protected your PC" window, because the installer isn't signed. Click **More info**, then **Run anyway**.
3. Close Blender. On the app's first page, press **Add the Blender plugin**, then start Blender.

If the plugin button doesn't work, download `EasyToAnimate-Link.zip` from the [latest release](https://github.com/SoreDevelopment/EasyToAnimate/releases/latest), drag it into the Blender window without unpacking it, and press **OK**.

To update, download the new setup and run it. Your drives stay. To remove the app, use **Settings > Apps** in Windows. Your drives stay in the `DriveRecorder` folder in your user folder until you delete it.

## Your first animation

1. **Bring in a car.** Drop in a GLB, glTF, FBX, OBJ, BLEND or ZIP file, or press **Use the sample car**.
2. **Check the wheels.** The rings should sit on the wheels, and the arrow should point out of the front. You can also type the name of a real car to use its speed, acceleration and braking.
3. **Drive.** Recording starts when you press the throttle. Press **Finish** when you're done.
4. **Get the code.** In Blender, press **N** in the 3D view, open the **Drive** tab and type the code.

| | |
| --- | --- |
| ![Checking the wheels](docs/wheels.png) | ![The code for Blender](docs/code.png) |

### Controls

| | Xbox controller | Keyboard |
| --- | --- | --- |
| Throttle | RT | W or Up |
| Brake and reverse | LT | S or Down |
| Steer | Left stick | A and D, or Left and Right |
| Handbrake | A | Space |
| Change the camera | Y | C |
| Start over | X | R |
| Finish | B | Esc |

## Good to know

- You can drive in your own scene: press **Bring in a scene**, then click the road where the car should start.
- Models with separate wheels work best. Wheels that are part of the body can't turn.
- Cars don't crash into things.
- A code works for 24 hours. You can turn it on again in **History**.
- The figures for real cars are approximate, and the suspension is an estimate for each kind of car.

## Accounts and your data

You don't need an account. Without one, everything stays on your computer, and codes work only there.

With an account, your codes work on other computers too, and you can publish drives. The app then sends these to the EasyToAnimate server:

- your name, email address and password. The server keeps only a hashed form of the password, which can't be turned back into the password.
- the drives you get a code for while signed in: the car, the recorded movement and, if you include it, the scene.
- for drives you publish, a short video. Everyone can see it, together with your name.

**Showcase** shares only the video. **Free for everyone** also lets anyone bring the car into Blender, so check first that the car's license allows you to share it.

The server also remembers which devices are signed in, and the names, dates and codes of your drives. Your internet address is only used to limit repeated sign-in attempts and isn't saved. Whoever runs the server can see what is stored on it, private drives included, so don't upload anything secret. You can delete a drive in **History**.

The account options in **Settings**, such as two-step sign-in, a way back in after a forgotten password, and deleting your account, need a server update that isn't online yet. Until then, keep your password safe.

## Build it yourself

You need [Node.js](https://nodejs.org) 22 or newer.

```sh
npm ci
npm test
npm run win
```

The installer ends up in `release/`. `service.json` holds the address of the server for accounts. Delete it to build an app without accounts, or put the address of your own server there.

| Folder | What is in it |
| --- | --- |
| `src/` | The app's window: driving, detecting wheels, recording |
| `main.js`, `online.js` | Files, codes, finding Blender, accounts |
| `blender/` | The Blender plugin |
| `test/` | Tests |

The code of the server is not in this repository.

## Help and ideas

[Open an issue](https://github.com/SoreDevelopment/EasyToAnimate/issues) if something doesn't work. [CONTRIBUTING.md](CONTRIBUTING.md) says what to include.

## License

EasyToAnimate is free software under the [GNU General Public License, version 3 or later](LICENSE). Parts made by others are listed in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt). Animations you make with it are yours, but the car or scene model you use keeps its own license.

Car names are trademarks of their owners and are only used to describe the cars. This project is not connected to those companies, to Blender or to Microsoft.
