# Squad server

Passes squad updates between players who are not on the same home network. One small Cloudflare Worker with a room (a Durable Object) for each squad. It stores and logs nothing, and a room's code is its only key.

- An update goes out when a position, map, task or needed item changes, at most every `GAP_SECONDS` (`wrangler.toml`). The app gets the number when it connects, so changing it needs only a new deploy here.
- On the free plan squads stop until midnight UTC when the daily limit is used up. There is no bill.

## Put it online

Needs a free Cloudflare account. Run this in this folder:

    npx wrangler@4.160.0 login
    npx wrangler@4.160.0 deploy

With more than one account, set `CLOUDFLARE_ACCOUNT_ID` to the right one first.

It runs at `https://exfilscout-squad.exfilscout.workers.dev`. Installed apps know only that address, so a new one needs a release of the app, and the old one has to stay until everybody has updated. It is written with `wss://` in two places:

1. `SERVER` in `src/Squad.tsx`.
2. `connect-src` in `src-tauri/tauri.conf.json`. Without it the app is not allowed to connect.

With an empty `SERVER` the app hosts squads on the home network only.

## Test

`npm run test:server` starts the server on this computer and plays a squad on it. `npm run test:server -- wss://exfilscout-squad.exfilscout.workers.dev` plays on the live one. `VITE_SQUAD_SERVER=ws://127.0.0.1:8787` points a development build at a local one.
