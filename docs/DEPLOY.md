# Deploying the demo to Laravel Forge

One Ubuntu server managed by Forge runs everything:
- Nginx in front, with HTTPS at Cloudflare's edge for the on-forge.com domain.
- One Node daemon running the API, the built console, mcp-inventory, mcp-crm and the mock CRM, all in one process (`DEMO_MODE=1`, D30).
- Postgres with pgvector in Docker, reachable from the server only.

```
browser ──HTTPS──> Cloudflare ──> Nginx :443 ──> node apps/api/dist/main.js (127.0.0.1:4000)
                                                   ├─ console (apps/console/dist)
                                                   ├─ mcp-inventory  (in-memory MCP transport) ──> Postgres 127.0.0.1:5433 (Docker)
                                                   ├─ mcp-crm        (in-memory MCP transport) ──> mock CRM 127.0.0.1:4010 (same process)
                                                   └─ Anthropic API, Voyage
```

Site: https://leads-copilot-j2xpx9zb.on-forge.com. The site folder is `/home/forge/leads-copilot-j2xpx9zb.on-forge.com`. That is Forge's convention, `/home/forge/<site domain>`, for a site without zero-downtime deployments, where the repository is cloned straight into the folder. Confirm it on the site's overview page in Forge. Every command below runs as the `forge` user over SSH, unless it says `sudo`.

Files referred to:
- `deploy/forge-deploy.sh`
- `deploy/daemon.md`
- `deploy/nginx-site.conf`
- `.env.production.example`

## 1. Server

- **Server:** Forge > Create server > Laravel VPS, type App server, Ubuntu.
- **Region:** pick the one closest to Dubai (for example Bahrain, Mumbai or Frankfurt, depending on what the provider offers).
- **Memory: at least 2 GB of RAM.** The API process stays well under 512 MB (`--max-old-space-size=512`; measured RSS is in D30). The peak is the build on deploy (`pnpm install` plus `vite build`), plus Postgres.
- **With 1 GB, add swap:**
  ```
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  ```
- **MySQL:** the App server comes with it and we do not use it. Stop it to free about 400 MB:
  ```
  sudo systemctl stop mysql && sudo systemctl disable mysql
  ```

### Node 22

The build and the daemon need Node 22. Check over SSH:
```
node -v          # must print v22.x
which node       # the path for the daemon command, usually /usr/bin/node
```
- **If it prints another version,** install Node 22 from NodeSource. Forge servers use the NodeSource packages, so this replaces the existing Node:
  ```
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
  node -v
  ```
- **pnpm:** nothing to install. Node 22 ships corepack, which runs the exact pnpm version pinned in `package.json` (`packageManager`). The deploy script installs corepack's `pnpm` shim into `~/.local/bin` (no sudo needed). For your SSH sessions, do the same once:
  ```
  mkdir -p ~/.local/bin && corepack enable --install-directory ~/.local/bin
  ```
  Ubuntu's default `~/.profile` adds `~/.local/bin` to PATH when the folder exists. Log in again, then `pnpm -v` should print the pinned version.

## 2. Postgres in Docker

The container should already be running as:
- container `leadcopilot-db`, image `pgvector/pgvector:pg16`;
- published on `127.0.0.1:5433`, named volume `leadcopilot_pg`, restart `unless-stopped`.

For reference, or to recreate it on a new server, without ever pasting a placeholder password:
```
PGPASS="$(openssl rand -hex 24)"
docker run -d --name leadcopilot-db --restart unless-stopped \
  -e POSTGRES_USER=lead -e POSTGRES_DB=lead_copilot -e POSTGRES_PASSWORD="$PGPASS" \
  -p 127.0.0.1:5433:5432 -v leadcopilot_pg:/var/lib/postgresql/data \
  pgvector/pgvector:pg16
unset PGPASS
```

**Why `127.0.0.1:5433` and not `5433`.** Docker publishes ports by writing its own iptables rules, which run before ufw. A plain `-p 5433:5432` would expose Postgres to the internet even though Forge's firewall shows the port closed. Binding to 127.0.0.1 keeps it reachable only from this server.

**The DATABASE_URL line.** Print it from the running container, so the password never goes through your clipboard history as a placeholder you forgot to replace:
```
echo "DATABASE_URL=postgres://lead:$(docker exec leadcopilot-db printenv POSTGRES_PASSWORD)@127.0.0.1:5433/lead_copilot"
```
Check pgvector (already verified, for reference):
```
docker exec leadcopilot-db psql -U lead -d lead_copilot -c "CREATE EXTENSION IF NOT EXISTS vector; SELECT extversion FROM pg_extension WHERE extname = 'vector';"
```
The API also runs `CREATE EXTENSION IF NOT EXISTS vector` itself, in its first migration.

## 3. Forge site

Forge > server > Sites > New site:
- **Domain:** the Forge-provided `leads-copilot-j2xpx9zb.on-forge.com`. Forge handles the DNS.
- **Type:** "Other". There is no PHP, and Nginx only proxies to the daemon.
- **Repository:** `lead-copilot`, branch `main`.
- **Zero-downtime deployments:** off. The repository is cloned straight into the site folder, which is what the deploy script and daemon expect.
- **Composer and migrations:** don't let Forge install Composer dependencies or run its own migrations if it offers to.

## 4. Environment

Forge: site > Environment. Paste `.env.production.example` and fill it in.

**Values to generate.** Generate the secrets on the server and paste the output:
```
openssl rand -base64 12   # DEMO_PASSCODE: what visitors type on the login page
openssl rand -base64 12   # DEMO_PASSCODE_2 (optional): a second passcode that also works
openssl rand -hex 32      # SESSION_SECRET
openssl rand -hex 32      # WHATSAPP_APP_SECRET
```
- **`DATABASE_URL`:** the line printed in step 2.
- **`ANTHROPIC_API_KEY`:** a separate key for the demo. Create it in its own workspace in the Anthropic Console and give that workspace a monthly spend limit. That limit sits on top of the app's own daily cap (`DEMO_DAILY_BUDGET_USD=2`).
- **`VOYAGE_API_KEY`:** for soft ranking. Without it, search falls back to keyword ranking and `/healthz` shows the embedder as off, which is not an error.

**If it doesn't start.** The API refuses to start in production if a secret is a development default or too short. The daemon log says which one.

## 5. Deploy script and first deploy

Forge: site > Deployments > Deploy script. Replace its contents with `deploy/forge-deploy.sh`. The script:
1. pulls `main`;
2. runs `pnpm install --frozen-lockfile` and `pnpm build`, which builds the console and bundles the API into `apps/api/dist` (plain JS, no tsx at runtime);
3. restarts the daemon.

There is no migrate step: the API applies pending migrations itself on start.

**The daemon line.** It has a placeholder, `daemon-REPLACE_WITH_DAEMON_ID`. You only get the id in step 6, so for the very first deploy:
- comment out the last `sudo` line with `#`, then click Deploy now;
- check the deployment log ends with "Built apps/api/dist (...)".

**`sudo` must work without a password.** The restart uses `sudo -n supervisorctl`. Check that the forge user may run it without a password:
```
sudo -n supervisorctl status
```
- If it lists programs, you're set.
- If it says a password is required, keep that line commented out. Restart the daemon after each deploy with the daemon's Restart button in Forge instead.

## 6. Daemon

Forge: server > Daemons > New daemon, with the exact settings in `deploy/daemon.md`. The command is:
```
/usr/bin/node --max-old-space-size=512 apps/api/dist/main.js
```
- directory: the site folder;
- user: `forge`;
- processes: 1;
- start seconds: 5;
- stop wait seconds: 30.

**The daemon id.** After saving, Forge lists the daemon with its id, also visible in the daemon's URL. The supervisor program is `daemon-<id>`; `sudo supervisorctl status` over SSH shows the name too.
- Put the name into the deploy script: `DAEMON="daemon-<id>"`.
- Uncomment the restart line and save.

**The first start fails, and that's expected.** The daemon log shows:
```
Migrations applied: 001_schema, ...
Cannot start the API: The listings table is empty. Load the seed once: pnpm deploy:seed ...
```
Supervisor gives up after a few attempts until the seed is in (step 9).

## 7. Nginx

Forge: site > Nginx > Edit. Replace the `location / { ... }` block with the contents of `deploy/nginx-site.conf` and save. Forge checks the config and reloads Nginx. The block:
- proxies everything to `127.0.0.1:4000`;
- gives `/events` the settings Server-Sent Events need (no buffering, no cache, 1 h read timeout, HTTP/1.1 with an empty Connection header);
- sets `X-Forwarded-*`, which the API trusts only from 127.0.0.1;
- limits request bodies to 1 MB;
- takes the visitor's address from Cloudflare's `CF-Connecting-IP`. The on-forge.com domain is proxied by Cloudflare, so without it every visitor would share the rate limit of one Cloudflare edge address.

## 8. HTTPS

The on-forge.com domain already serves HTTPS: Cloudflare terminates it with its own certificate. On 2026-12-02 it was valid, issued by Google Trust Services, with 79 days left, and Cloudflare renews it. Check it:
```
pnpm deploy:check        # from your laptop; the "HTTPS certificate" line
```
Request a certificate in Forge (site > SSL > Let's Encrypt) only if that check fails. With a custom domain later, you will need one (step 13).

## 9. First seed

Over SSH, in the site folder:
```
cd /home/forge/leads-copilot-j2xpx9zb.on-forge.com
pnpm deploy:seed
```
It runs from the build with plain node and reads the site's `.env`. It is safe to re-run. In order, it:
1. applies migrations;
2. upserts the agency and 200 listings (`db:load`);
3. embeds the listings with Voyage (`db:embed`, about $0.001; on later runs only missing or changed listings);
4. loads the 7 recorded demo conversations, shifted to now (`demo:load`, no model calls).

Then it prints a summary. Then restart the daemon: Forge's Restart button, or `sudo supervisorctl restart daemon-<id>:*`. On start, the API puts the approved demo conversations back into its in-memory mock CRM. The daemon log shows:
```
mock CRM in this process on http://127.0.0.1:4010
API on http://127.0.0.1:4000, production, demo mode (single process), serving the built console
CRM: re-synced 5 approved conversation(s)
```

## 10. Verify

**From your laptop:**
```
DEPLOY_PASSCODE='<the demo passcode>' pnpm deploy:check
```
Or run it without the variable and type the passcode when asked; it is not echoed. Each check prints pass or fail:
- the HTTPS certificate;
- `/healthz`: db, inventory and crm up, plus the embedder status and the process's memory;
- the login page, served with `X-Robots-Tag: noindex`;
- an SSE connection to `/events`. It must receive the 20 s keep-alive ping within 30 s, which proves neither Nginx nor Cloudflare buffers the stream.

**Then a live session in the browser:**
1. Log in with the passcode.
2. In the lead phone panel, pick a preset lead or "New lead", and send a message.
3. Without refreshing:
   - the conversation shows "drafting";
   - the draft appears in 5 to 15 s;
   - the profile fills in.
4. Approve with A or the button. The reply appears on the phone, and the header says "CRM synced".
5. Open the CRM tab: the normalized contact next to the raw mock CRM record.
6. Open Runs: the dashboard includes the new turn.

## 11. Updating later

```
git push origin main
```
Then in Forge, site > Deploy now. Or turn on Quick deploy to deploy on every push.
- **What the deploy script does:** pulls, installs, builds, and restarts the daemon. The API applies new migrations on start.
- **Running turns survive:** turns that were in progress during the restart run again on start (D22).
- **The CRM is refilled on every restart:** the in-memory mock CRM is filled again from the approved conversations.
- **After a deploy,** run `pnpm deploy:check` again.

## 12. Troubleshooting

**The draft only appears after a refresh.** Something buffers `/events`:
- Check that the `location /events` block from `deploy/nginx-site.conf` is in the site's Nginx config, with `proxy_buffering off`.
- `pnpm deploy:check` names the problem. "no ping within 30 s and not even the ready event arrived" means buffering.
- The API also sends `X-Accel-Buffering: no` on `/events`.

**502 Bad Gateway.** Nginx cannot reach 127.0.0.1:4000: the daemon is down.
- Look at the daemon log in Forge, or `sudo supervisorctl status`. The reason is a line starting with "Cannot start the API:":
  - "Postgres is not reachable": the container is stopped (`docker ps`, `docker start leadcopilot-db`), or `DATABASE_URL` is wrong.
  - "listings table is empty": run step 9.
  - "SESSION_SECRET is a development default": fix the environment (step 4).
- **After fixing it,** restart the daemon. Supervisor stops retrying after a few fast failures (state FATAL), so it will not come back on its own.

**`/healthz` returns 503.** The body names the dependency:
- **`db`:** Postgres stopped or unreachable.
- **`inventory`:** the inventory query failed, usually the same as `db`, or an empty listings table.
- **`crm`:** the in-process mock CRM did not answer. Check that nothing else holds port 4010 (`ss -ltnp | grep 4010`). The API reuses whatever answers there, and binds it otherwise.
- **`embedder`** (never causes a 503): `"off: ..."` means no `VOYAGE_API_KEY`, so search uses keyword ranking.

**Login says "too many attempts" for everyone.** The visitor address is not reaching the API: check the `set_real_ip_from` / `real_ip_header` lines from `deploy/nginx-site.conf`.

**The deploy fails at `sudo -n supervisorctl`.** The forge user cannot restart daemons without a password on this server. Comment out the line and use the daemon's Restart button (step 5).

## 13. Custom domain later

1. Add an A record for the domain pointing at the server's IP, at your DNS provider.
2. Forge: site > Domains: add the domain, as an alias or as the main domain.
3. Forge: site > SSL > Let's Encrypt for that domain. Without Cloudflare in front, Nginx terminates HTTPS itself.
4. Without Cloudflare, the `real_ip` lines are harmless: other peers keep their own address.
5. Run `pnpm deploy:check https://your.domain`.

## 14. Moving to a container platform or AWS later

The artifact is the same anywhere:
- `pnpm install --frozen-lockfile && pnpm build`;
- then `node apps/api/dist/main.js` with the environment from `.env.production.example`;
- plus the `db/`, `data/` and `apps/console/dist/` folders next to it.

The API finds the repository root by looking for `pnpm-workspace.yaml`.

**Container platforms.** A Dockerfile is the build stage plus the runtime, with Postgres from a managed service with pgvector (RDS for PostgreSQL 16 or Aurora, which both support pgvector).

**What changes with more than one instance:**
- run the mock CRM, or a real CRM, as its own service and point `MOCK_CRM_URL` at it;
- set `DEMO_MODE` off. MCP servers are then spawned over stdio, which needs the dev dependencies (tsx). For a production multi-instance setup, keep the in-process transport for the inventory instead;
- move the in-memory rate limits to a shared store.

The per-conversation advisory lock already works across instances (D22). On AWS, `LLM_PROVIDER=bedrock` switches the models without code changes (D10).
