# Lead Copilot: Forge deploy script (docs/DEPLOY.md step 5).
# Paste this into Forge: site > Deployments > Deploy script (replace what is there).
# Runs as the forge user on every deploy. The API applies pending database migrations itself
# when it starts, so there is no migrate step here (D30).
#
# >>> Before the first deploy, replace REPLACE_WITH_DAEMON_ID below with your daemon's id
# >>> (docs/DEPLOY.md step 6 explains where Forge shows it).

set -euo pipefail

# Forge sets FORGE_SITE_PATH for deploy scripts; the fallback is Forge's usual site folder.
cd "${FORGE_SITE_PATH:-/home/forge/leads-copilot-j2xpx9zb.on-forge.com}"

git pull origin main

# Node 22 ships corepack, which runs the exact pnpm version pinned in package.json ("packageManager").
# Its shims go in ~/.local/bin (no sudo), so root scripts that call `pnpm --filter ...` find pnpm too.
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
mkdir -p "$HOME/.local/bin"
corepack enable --install-directory "$HOME/.local/bin"
export PATH="$HOME/.local/bin:$PATH"
node -e 'const [maj] = process.versions.node.split("."); if (Number(maj) < 22) { console.error(`Node ${process.versions.node} is too old: Lead Copilot needs Node 22 (docs/DEPLOY.md, "Node 22")`); process.exit(1); }'

# Dev dependencies are needed to build (TypeScript, Vite, esbuild), even if the site env says production.
NODE_ENV=development pnpm install --frozen-lockfile

# Builds the console (apps/console/dist) and bundles the API (apps/api/dist). Production runs plain node.
pnpm build

# Restart the API daemon so it runs the new build (and applies any new migrations on start).
# >>> PLACEHOLDER: set your daemon id, e.g. daemon-123456 <<<
DAEMON="daemon-REPLACE_WITH_DAEMON_ID"
sudo -n supervisorctl restart "${DAEMON}:*"

echo "Deployed $(git rev-parse --short HEAD). Check it: pnpm deploy:check (from your laptop)."
