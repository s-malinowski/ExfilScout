# Credits and licences

ExfilScout is an independent, free fan project. It is not affiliated with Battlestate Games. It contains no code or artwork from other companion apps.

- **Game data** (tasks, items, prices, maps, hideout, traders): downloaded from json.tarkov.dev, a community project.
- **Map drawings**: loaded from assets.tarkov.dev and maps.tarkov.dev. SVG maps by Shebuka and contributors, https://github.com/the-hideout/tarkov-dev-svg-maps, CC BY-NC-SA 4.0. They may not be used commercially or in cheating software. ExfilScout shows one floor at a time and mutes the colours. To find ways on foot it reads the shapes of the downloaded drawing and, on some maps, of the map pictures on your computer. Downloaded pictures are kept in the app's cache for up to 30 days; the result is kept in memory only and never saved or passed on. The app contains none of the pictures, only a list of the places of stairs (`src/stairs.json`) that was made by looking at them.
- **End of the Line**: loaded from https://tarkovmappro.com, drawn by Tarkov Map Pro, CC BY-NC-SA 4.0 (https://creativecommons.org/licenses/by-nc-sa/4.0/). Shown with other colours, with room names added and quest marks hidden. The spare sketch (`public/maps/end-of-the-line.svg`) was made for ExfilScout after the floor plan shown in the game.
- **Task guides**: loaded on demand from the Escape from Tarkov Wiki, https://escapefromtarkov.fandom.com, through its public interface. The text is by the wiki's contributors, CC BY-NC-SA, and is shortened and split into steps. The pictures are not under that licence as a whole: they belong to their authors or to Battlestate Games. The app shows them with the uploader's name and a link to their page, and contains none of them.
- **Map geometry** (`src/maps.json`): taken from https://github.com/the-hideout/tarkov-dev, MIT licence, text below.
- **Libraries**: Tauri, React, Leaflet, node-qrcode, rusqlite, SQLite and their dependencies. Their licence texts are in `LICENCES.txt`.
- **Screenshots** in `docs`: they show the map drawings, so CC BY-NC-SA 4.0 applies to them too.

The MIT licence of ExfilScout covers its own code only, not the map drawings.

## MIT licence for the map geometry

MIT License

Copyright (c) 2019 Oskar Risberg

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
