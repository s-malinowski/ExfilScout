# ExfilScout

A free companion app for Escape from Tarkov on Windows. It shows your position, tasks and extracts on the map, tracks quests from the game's own logs, and checks item prices. No account, no subscription, no server.

![Customs with active tasks and a route to one of them](docs/map.png)

Made in spare time. Game patches can break parts of it until they are updated.

## What it does

- **Map**: your position after each in-game screenshot, task spots, extracts with what they cost, bosses, spawns, locks, hazards, BTR stops, containers and loose loot. Floors can be switched.
- **Guide me**: rings the spots of a task on the map and shows the way and the distance.
- **Bring**: before a raid, pick the map and see which markers, items, keys and gear your accepted tasks need there.
- **Overlays**: a minimap and a compass that stay above the game and leave the screen outside raids.
- **Tasks**: reads accepted, finished and failed tasks from the game logs. Regular, PvE and seasonal characters are kept apart.
- **Price check**: point at an item and press a key, or just hover. Shows the flea price, the best trader, the 48-hour trend, which tasks and hideout stations need it, and barters that take it. For ammo also penetration, damage and bleeding.
- **Ammo**: every round by caliber, with penetration, damage, bleeding and where to buy it. Search by round, caliber or gun, filter by penetration, bleeding or what you can buy now, and click a column to sort.
- **Guns**: swap parts and see ergonomics, recoil, weight and price change, or let the app find the best build for less recoil, better ergonomics or the lowest price, within your budget and from parts you can buy. A limit on what one point may cost keeps out parts that are dear for what they add. Parts you like can be kept, and builds saved.
- **Notifications**: Windows tells you when a craft or a timer ends, but never during a raid.
- **Items, hideout, traders and statistics**, plus the live map on your phone over your home network.

| Price check | Minimap | Compass |
|---|---|---|
| ![Price card](docs/price.png) | ![Minimap](docs/minimap.png) | ![Compass](docs/compass.png) |

## Is it safe?

ExfilScout reads the log files and screenshots the game writes to disk. The price check takes a small picture of the screen around the cursor and reads it with Windows text recognition; the picture is not saved or sent. The app never touches game memory, network traffic or game files.

Even so, only Battlestate Games decides what is allowed in its game, and it has not approved this app. Use it at your own risk.

The app downloads game data from json.tarkov.dev and maps from tarkov.dev, and asks GitHub for a new version. Your progress stays on your computer.

## First run

1. In the game, bind a screenshot key under Settings, Controls, and use borderless mode.
2. In ExfilScout, open Settings, check both folders, then choose **Import from logs**.
3. Set your level and faction there, trader levels under Traders, and station levels under Hideout.
4. Press the screenshot key in a raid to see your position.

The installer is not signed, so Windows SmartScreen may warn about it.

## Updates

From version 0.4.0 on, ExfilScout updates itself when it starts, but never while the game is running. Every update is signed, and one with a wrong signature is refused. You can turn this off in Settings and use the button there instead. Older versions need one last manual download.

## Hotkeys

All of them can be changed in Settings.

| Key | Action |
|---|---|
| Alt+D | Check the price of the item under the cursor |
| Ctrl+Alt+M, Ctrl+Alt+C | Show or hide the minimap, the compass |
| Ctrl+Alt+E | Guide to the next extract |
| Ctrl+Alt+=, Ctrl+Alt+- | Zoom the map in, out |
| Ctrl+Alt+L | Lock overlays, so clicks reach the game |
| Ctrl+Alt+F | Fade overlays |
| Ctrl+Alt+X | Clear the target |

Hold Alt and drag to move an overlay. Alt + right click on the map or minimap marks a spot.

## Known limits

- Your position updates only when you take a screenshot. The game does not report it any other way.
- The game does not log your level, trader levels or hideout, so you set them by hand.
- The price check reads English item names only. A few items with very small or unusual names are not recognised.
- The BTR route is not tracked; you can note the stop where you saw it.
- Bring does not list items that only the game calls quest items, or a choice the task leaves to you.
- Task data comes from tarkov.dev, so tasks added in the last few days can be missing. The app says when you have one.
- Windows only.

Progress is stored in `%APPDATA%\app.exfilscout.desktop\exfilscout.db`. Use **Save backup** in Settings to export a profile.

## Build

Needs Node 22, stable Rust and a C compiler.

    npm install
    npm run tauri dev
    npm run release

`npm run release` makes the installer without the paths of your computer in it. It signs the installer for automatic updates only if the project's update key is on the computer. Tests: `npm test`, and `cargo test --lib` in `src-tauri`. After changing dependencies, run `python licences.py`.

## Licence

The code is under the MIT licence. The map drawings are not: they are CC BY-NC-SA 4.0, so an app that shows them must stay non-commercial. See [THIRD_PARTY.md](THIRD_PARTY.md).

ExfilScout is an independent fan project, not affiliated with Battlestate Games.
