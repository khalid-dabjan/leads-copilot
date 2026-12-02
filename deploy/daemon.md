# Lead Copilot: Forge daemon (docs/DEPLOY.md step 6)

Forge: server > Daemons (Background Processes) > New daemon. One daemon runs the whole demo: the API,
mcp-inventory, mcp-crm and the mock CRM, in one Node process (DEMO_MODE=1, D30).

| Field | Value |
| --- | --- |
| Command | `/usr/bin/node --max-old-space-size=512 apps/api/dist/main.js` |
| Directory | `/home/forge/leads-copilot-j2xpx9zb.on-forge.com` |
| User | `forge` |
| Processes | `1` |
| Start seconds | `5` |
| Stop wait seconds | `30` |
| Stop signal | `SIGTERM` (the default) |

Notes:
- **Node path.** Use the absolute path from `which node` over SSH (usually `/usr/bin/node`). Supervisor does not load your shell profile, so a node from nvm would not be on its PATH. It must print `v22.x` for `/usr/bin/node -v`.
- **Processes 1.** Turns are serialized per conversation in this process (D22) and the mock CRM keeps its state in memory. Two processes would fight over port 4010 and hold two different CRMs.
- **Stop wait 30 s.** On SIGTERM the API stops accepting requests and waits for running turns to finish (a turn takes 5 to 15 s), then exits. 30 s leaves room before supervisor kills it.
- **Start seconds 5.** The API connects to Postgres, applies pending migrations and checks the seed before it listens. If it exits within 5 s, supervisor counts the start as failed (and gives up after a few tries; see Troubleshooting in docs/DEPLOY.md).
- **Environment.** Nothing to set here: the API reads the site folder's `.env` (Forge's Environment tab) on start.
- **Logs.** Forge shows the daemon's output under the daemon's "View logs" (supervisor writes it to `/home/forge/.forge/daemon-<id>.log`). Startup refusals are one line starting with "Cannot start the API:".
- **Daemon id.** Forge lists the daemon with an id. The supervisor program is named `daemon-<id>`; that name goes into `deploy/forge-deploy.sh`. Over SSH, `sudo supervisorctl status` lists the names too.
