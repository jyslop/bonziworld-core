# BonziWORLD Core Build 9003

## Run
    cd server
    npm install
    GOD_PASSWORDS='long-admin-password' KING_PASSWORDS='long-mod-password' npm start
Then open http://localhost:3000. The server also serves ../client.

PowerShell: `$env:GOD_PASSWORDS='...'; npm start`

## Settings (environment variables)
| Name | Meaning |
|---|---|
| PORT | default 3000 |
| GOD_PASSWORDS | comma-separated; Admin (level 4) |
| KING_PASSWORDS | comma-separated; Moderator (level 3) |
| TRUST_PROXY | `true` only behind your own reverse proxy. Without it, everyone behind the proxy shares one IP |
| VAULT_CODES | e.g. `secretword:headphones,otherword:unicorn` |

Proxy blocklists go in `server/badip/`. Bans are saved to `server/data/bans.json`.

## Icons (client/img/desktop/icons/)
message_log.png, my_stuff.png, debug.png, admin_panel.png (shown at 48x48), mute.png (16x16).
Change the `src` values in `client/index.html` if your names differ.

## Security measures carried over from the reference
Text normalising and control-character stripping, HTML escaping (by the client, or by the server for
kick/ban reasons), login proof of work, per-IP login limits, rate-limited message queue, poll limits and
vote gap, proxy blocklist, timed and permanent bans, level-checked commands, media host whitelist.

Tightened: media URLs are matched by hostname; bans target an exact user ID; passwords are not in the
source; X-Forwarded-For is ignored unless TRUST_PROXY is set; rooms are stored in a Map; staff cannot
act on equal or higher ranks; admin regexes run with a timeout.

## Client assets missing from the mirrored copy
- liblipspeak.js / espeak.js: replaced by a browser speechSynthesis stand-in (no lip sync). Keep your originals if you have them.
- Hat sprites (only dank, cigar, illuminati, propeller are present) and img/haticon/.
- img/desktop/error.png, img/misc/logo.png, img/misc/sparkybuddy.webp, vault.mp3, astley.mp4 (rickroll).
