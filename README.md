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

