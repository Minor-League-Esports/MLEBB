# MLEBB

Discord bot for Minor League Esports — role/nickname sync and tracker lookups.
Season intent forms are temporarily disabled.

## Setup

```bash
npm install
```

Create a `.env` file in the project root (gitignored, never commit it):

```bash
# Discord bot token (Discord Developer Portal -> your app -> Bot -> Token)
TOKEN=your_discord_bot_token

# Digital Ocean managed Postgres connection string
# (Databases -> your cluster -> Connection Details -> Connection string)
# IMPORTANT: the cluster's default connection string points at `defaultdb`, which does NOT
# have the `mledb` schema this bot queries - use `sprocket_main` as the database name instead.
connstring=postgresql://user:password@host:port/sprocket_main?sslmode=require

# Optional: only needed if SSL hostname verification fails against the DO cluster
DB_SERVERNAME=your-db-servername.db.ondigitalocean.com

# Optional: comma-separated server IDs where bb.list/bb.fix may run (they act on the server
# they're sent in; sending them in the staff server targets the main MLE server).
# Defaults to just the main MLE server.
ROLE_SYNC_GUILDS=172404472637685760,second_server_id,third_server_id
```

The bot verifies its DB connection against `ca-certificate.crt` (the Digital Ocean cluster's
project CA certificate, committed in this repo; download it from the DO dashboard under the
database's Connection Details) — Digital Ocean's managed Postgres requires SSL.

### Discord application setup

The bot needs these **Privileged Gateway Intents** enabled (Developer Portal -> your app ->
Bot -> Privileged Gateway Intents):
- Server Members Intent
- Message Content Intent

When inviting the bot to a server (OAuth2 -> URL Generator), use **Guild Install** with the
`bot` scope and at minimum: View Channels, Send Messages, Read Message History, Add Reactions,
Manage Roles, Manage Nicknames, Embed Links.

## Running

```bash
npm start   # compiles TypeScript and runs dist/index.js
npm run dev # runs src/index.ts directly with live reload
```

## Container deployment

The production image builds TypeScript in a separate stage and runs as the
unprivileged `node` user. Runtime credentials are not copied into the image.
Build and run it locally with rootless Docker:

```bash
docker build -t mlebb:latest .
docker run --rm --init --name mlebb-bot \
  --env-file "$HOME/.config/mlebb/.env" \
  mlebb:latest
```

For automatic deployment, `.github/workflows/deploy-mlebb.yml` builds each
revision pushed to `main` on the deployment host and restarts a systemd user
service. It follows the rootless Docker and SSH deployment pattern used by the
datasets repository. The SSH deployment user must have rootless Docker and a
running systemd user manager; enable lingering for that account so the service
continues after logout. As an administrator, run
`sudo -A loginctl enable-linger DEPLOY_USER`; as the deployment account, run
`systemctl --user enable --now docker.service`.

On the host, create `~/.config/mlebb` with mode `700`. Put the bot environment
variables from the setup section above in `.env` (mode `600`). The database
CA certificate is included in the image. Google credentials are not required
while intent forms are disabled; restoring them will also require restoring
the credential mount in the service.

Install the forced-command bootstrap once from a checkout of this repository:

```bash
install -d -m 700 "$HOME/.local/bin"
install -m 755 deploy/rootless/deploy-bootstrap.sh "$HOME/.local/bin/deploy-mlebb"
```

Add a dedicated SSH public key to the deployment user's
`~/.ssh/authorized_keys` with this forced command, replacing the home path and
key. Keep the `.ssh` directory private and the `authorized_keys` file
user-readable only:

```text
restrict,command="/home/DEPLOY_USER/.local/bin/deploy-mlebb" ssh-ed25519 YOUR_PUBLIC_KEY
```

Configure these repository secrets in GitHub (do not put their values in this
repository):

- `MLEBB_DEPLOY_HOST` — deployment host name or address.
- `MLEBB_DEPLOY_USER` — the rootless deployment account.
- `MLEBB_DEPLOY_KNOWN_HOSTS` — verified SSH host-key entry for that host.
- `MLEBB_DEPLOY_SSH_KEY` — private key corresponding to the authorized key.

The first successful deployment installs and enables the `mlebb.service` user
unit. Later deployments update the image and unit, restart the service, and
restore the prior image/unit if activation fails. The SSH key can deploy
container build instructions and therefore has the deployment user's Docker
privileges; keep it dedicated and restrict its access.

## Commands

All commands below (except `bb.ping` and `bb.help`) are restricted — see `src/index.ts`:
- Admin user IDs (`ADMIN_IDS`) can run all enabled commands.
- The staff server's leadership role can run `bb.list`, `bb.fix` and `bb.lookup` from that server.
- Anyone with a role named exactly `SYNC_ROLES_BB`, or the Manage Roles permission, can run
  `bb.list` and `bb.fix` in any server listed in `ROLE_SYNC_GUILDS`. The role itself needs no
  Discord permissions; create it separately in each server.

- `bb.ping` — ungated health check, replies "pong". No DB or permission requirements; use this
  to confirm the bot is online and receiving messages.
- `bb.help` — ungated, posts this command list (with parameters) so any user can see what's
  available.
- `bb.list` — read-only: reports which role/nickname changes would be made, without applying them.
- `bb.fix` — same as `bb.list`, but actually applies the role/nickname changes.
- `bb.lookup <tracker or ballchasing URL>` — resolves a player's linked platform accounts.
