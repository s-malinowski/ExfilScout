# ExfilScout

A free companion app for Escape from Tarkov on Windows. It shows your position, tasks and extracts on the map, tracks quests from the game's own logs, and checks item prices. No account, no subscription.

![Customs with active tasks and a route to one of them](docs/map.png)

Made in spare time. Game patches can break parts of it until they are updated.

## What it does

- **Map**: your position after each in-game screenshot, task spots with an icon for what to do there and the area where it counts, extracts with what they cost, bosses, spawns, locks, hazards, BTR stops, containers and loose loot. Floors can be switched.
- **Guide me**: rings the spots of a task on the map and shows the way and the distance. The way leads around walls and buildings, up stairs, and past locked rooms and mines, and says which key a door needs. It can be turned off for each map under Layers, which leaves a straight line; End of the Line always has one.
- **Raids**: ranks the maps by what your accepted tasks can finish there, unlock and pay. Pick one and the tasks you want to do there, and get what to bring and the shortest order of the stops up to an extract. Your first screenshot in every raid puts the stops into the best order from where you spawned, also without a plan. As a Scav you are led to the nearest Scav extract instead.
- **Guides**: steps and pictures for a task from the Escape from Tarkov Wiki, matched to its objectives. They open when you click a task spot, in the plan, on the Tasks page, and over the minimap. A guide is downloaded when you open it or start a plan with its task, and then stays on your computer.
- **Bring**: before a raid, pick the map and see which markers, items, keys and gear your accepted tasks need there.
- **Overlays**: a minimap with the raid time left, square or round, north up or turning with you, and a compass strip with the direction and distance of your goal and squad. They stay above the game and leave the screen outside raids.
- **Tasks**: reads accepted, finished and failed tasks from the game logs, also those from while the app was closed. Regular, PvE and seasonal characters are kept apart.
- **Price check**: point at an item and press a key, or just hover. Tells you to keep, use or sell it and why: tasks and hideout levels now and later, found in raid, keys, crafts and barters worth more than the sale. Shows the flea price, the best trader, the 48-hour trend, which tasks and hideout stations need it, and barters that take it. For ammo also penetration, damage and bleeding.
- **Ammo**: every round by caliber, with penetration, damage, bleeding and where to buy it. Search by round, caliber or gun, filter by the armor class it goes through (a rule of thumb), bleeding or what you can buy now, and click a column to sort.
- **Guns**: say what the gun should do (armor class, full auto, zoom, silencer, magazine, budget) and get the guns that can, each with its cheapest build and round. Then swap parts and see ergonomics, recoil, weight and price change, or let the app find the best build for less recoil, better ergonomics or the lowest price, within your budget and from parts you can buy. Pick any sight you like, by zoom or by name: it does not count in the ergonomics and recoil shown. The build follows every choice you make, and a list shows what each step up in price gives and what every extra point costs. Parts you like can be kept, and builds saved.
- **Guns for tasks**: Gunsmith and other tasks that want a certain gun get a build that meets every demand, as cheap as the app can find, with a checklist and a shopping list. If parts are still locked, it shows what is left to do for each.
- **Build codes**: copy a gun as a short text and send it to a friend, who pastes it on the Guns page.
- **Gear**: body armor priced with the plates it needs, helmets and headsets side by side. Put a set together and see what cannot be worn at once, how far you hear, what it weighs and costs.
- **How to get it**: click a locked offer to see the trader level, tasks, barter or craft that opens it.
- **Keep or sell**: open your stash, a case or the stash search and press Alt+S. Every item gets a mark: keep (a task, the hideout or a key you still need, and how many), sell (where and for how much), or check when the name could mean two things. It looks for the found-in-raid tick as well, so flea market prices are only shown for items you can list there. It reads the picture again after you scroll.
- **Kappa**: every item the Kappa container still needs is marked in the item lists, on the price card and in your stash, and the Items page lists them all.
- **Where to go**: maps ranked by how many of your accepted tasks you can move forward there in one raid.
- **Notifications**: Windows tells you when a craft, a timer, a station, the bitcoin farm or the water collector is done, and when a trader restocks whose offer you starred, but never during a raid. It can also tell you that a raid is about to start while you are in another window.
- **Keys**: every key with the doors it opens, the tasks that need it, its price, and whether you have it.
- **Raid results**: after a raid, one click says whether you survived. Stats show how often you do, also for each map, with Scav raids counted apart.
- **Game language**: the interface is in English. Names from the game can be in eleven languages, so the app and the price check match your game.
- **Squad**: on the Raids page one player hosts and sends the code to the others, up to ten, over the internet or, with **At home**, on the same home network without a server. You see each other on the map, with the age of the position, who needs an item, and which tasks you share. Maps can be sorted by shared tasks or by all tasks of the squad.
- **Items, hideout, traders and statistics**, plus the live map on your phone over your home network.

![A gun in the builder with its parts, the best build for less recoil and the price ladder](docs/guns.png)

| Price check | Minimap | Compass |
|---|---|---|
| ![Price card](docs/price.png) | ![Minimap](docs/minimap.png) | ![Compass](docs/compass.png) |

## Is it safe?

ExfilScout reads the log files and screenshots the game writes to disk. The price check takes a small picture of the screen around the cursor and reads it with Windows text recognition; the picture is not saved or sent. Marking your stash with Alt+S does the same with the whole screen, only while the marks are on. The app never touches game memory, network traffic or game files. Screenshots stay where they are unless you ask in Settings to clear them: then the ones that show your position go to the Recycle Bin.

Even so, only Battlestate Games decides what is allowed in its game, and it has not approved this app. Use it at your own risk.

The app downloads game data from json.tarkov.dev and maps from tarkov.dev, the End of the Line map from tarkovmappro.com when you open it, guides from escapefromtarkov.fandom.com when you open one, and asks GitHub for a new version. Your progress stays on your computer. Only while you are in a squad, your name, raid number, position, active tasks and needed items go to its members. Online they pass through the ExfilScout server at Cloudflare over an encrypted connection; the server can read them but stores and logs nothing. With **At home** they go straight over your network, without a server and without encryption.

## First run

1. In the game, bind a screenshot key under Settings, Controls, and use borderless mode.
2. ExfilScout opens with the first steps: pick the language of your game, check both folders, choose **Import from logs**, then set your level and faction.
3. Set trader levels under Traders, and station levels under Hideout.
4. Press the screenshot key in a raid to see your position.

The installer is not signed, so Windows SmartScreen may warn about it.

## Updates

From version 0.4.0 on, ExfilScout downloads a new version in the background and installs it when you close the app, but never while the game is running. The arrow at the top of the window installs it right away. Every update is signed, and one with a wrong signature is refused. You can turn this off in Settings and use only the arrow. Older versions need one last manual download.

## Hotkeys

All of them can be changed in Settings.

| Key | Action |
|---|---|
| Alt+D | Check the price of the item under the cursor |
| Alt+S | Mark what to keep and what to sell in the stash |
| Ctrl+Alt+M, Ctrl+Alt+C | Show or hide the minimap, the compass |
| Ctrl+Alt+E | Guide to the next extract |
| Ctrl+Alt+G | Guide to the current goal over the minimap, next page, close |
| Ctrl+Alt+N | Skip to the next stop of the raid plan |
| Ctrl+Alt+=, Ctrl+Alt+- | Zoom the map in, out |
| Ctrl+Alt+L | Lock overlays, so clicks reach the game |
| Ctrl+Alt+F | Fade overlays |
| Ctrl+Alt+X | Clear the target |

Hold Alt and drag to move an overlay. Alt + right click on the map or minimap marks a spot.

## Known limits

- Your position updates only when you take a screenshot. The game does not report it any other way.
- The game does not log your level, trader levels or hideout, so you set them by hand.
- The raid time left is the most it can be. A Scav joins later, and the clock starts again when you rejoin a raid.
- Scav raids are told apart by the profile id in the logs. For raids saved by an older version, import your logs once more in Settings.
- The game does not log how a raid ended, so you mark it.
- The price check reads names in the language chosen in Settings: English, Czech, French, German, Hungarian, Italian, Portuguese, Romanian, Slovak, Spanish or Turkish. It works best when Windows has that language too. It was tried in the game in English only. Guides and some new tasks are always in English.
- A few items with very small or unusual names are not recognised.
- Ways on foot are read from the map drawings and pictures, which have no heights and leave out some doors, fences and rooms. They were compared with the places in the game data, not walked in a raid. On Lighthouse about half of those places, and on Streets about one in six, lie in buildings without a floor plan: the way then leads through them in a straight line and says so. Of the unfinished building sites on Customs, one has no known way up. Doors that need power or a switch count as open. End of the Line shows a straight line; without a connection it only has a sketch of the TerraGroup level, which can be a few metres off.
- The price check cannot see whether an item was found in raid, so it only reminds you when that matters.
- The game does not tell which extracts you have. Check them at the start of the raid and pick another way out in the plan if needed.
- Pictures are matched to objectives by their captions. What does not fit one objective is shown for the whole task, and some tasks have no guide on the wiki.
- The BTR route is not tracked; you can note the stop where you saw it.
- Bring does not list items that only the game calls quest items, or a choice the task leaves to you.
- Task data comes from tarkov.dev, so tasks added in the last few days can be missing. The app says when you have one.
- Windows only.

Progress is stored in `%APPDATA%\app.exfilscout.desktop\exfilscout.db`. A copy is saved in the `backups` folder next to it every day you use the app, and the last seven are kept. If the file gets damaged, the newest good copy takes its place. **Load backup** in Settings also opens these copies, and **Save backup** exports a profile.

## Build

Needs Node 22, stable Rust and a C compiler.

    npm install
    npm run tauri dev
    npm run release

`npm run release` makes the installer without the paths of your computer in it. It signs the installer for automatic updates only if the project's update key is on the computer. Tests: `npm test`, and `cargo test --lib` in `src-tauri`. After changing dependencies, run `python licences.py`.

## Licence

The code is under the MIT licence. The map drawings are not: they are CC BY-NC-SA 4.0, so an app that shows them must stay non-commercial. See [THIRD_PARTY.md](THIRD_PARTY.md).

ExfilScout is an independent fan project, not affiliated with Battlestate Games.
