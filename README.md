# MLEBB

Discord bot for Minor League Esports — role/nickname sync, tracker lookups, and season intent forms.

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

The bot verifies its DB connection against `ca-certificate.crt` (DigiCert Global Root CA,
committed in this repo) — Digital Ocean's managed Postgres requires SSL.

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

## Deployment

The bot runs as a Docker container on a droplet. Every push to `main` runs
`.github/workflows/deploy.yml`, which type-checks the code, builds the image, pushes it to
`ghcr.io/minor-league-esports/mlebb`, then connects to the droplet over SSH and restarts the bot
on the new image. You can also start it by hand from the repo's **Actions** tab.

Only one copy of the bot may run at a time, or every command is answered twice: stop any other
copy (such as one on a PC) before the first deploy.

### One-time droplet setup

```bash
# Install Docker (includes the compose plugin)
curl -fsSL https://get.docker.com | sh

# A dedicated user for deploys. Note: the docker group is effectively root on this droplet.
adduser --disabled-password --gecos "" deploy
usermod -aG docker deploy
mkdir -p /opt/mlebb && chown deploy:deploy /opt/mlebb

# Secrets live only on the droplet
nano /opt/mlebb/.env          # same contents as the Setup section above
chmod 600 /opt/mlebb/.env && chown deploy:deploy /opt/mlebb/.env
```

If the Postgres cluster restricts **Trusted Sources**, add this droplet to them.

### SSH key for GitHub Actions

On your own computer, make a key used only for deploys (no passphrase):

```bash
ssh-keygen -t ed25519 -f mlebb_deploy -N "" -C "mlebb-deploy"
```

Add the contents of `mlebb_deploy.pub` to `/home/deploy/.ssh/authorized_keys` on the droplet.

### GitHub settings

Repo **Settings -> Environments -> New environment** named `production`, with these secrets:

| Secret | Value |
| --- | --- |
| `DEPLOY_HOST` | The droplet's IP address |
| `DEPLOY_USER` | `deploy` |
| `DEPLOY_SSH_KEY` | The full contents of the private key file `mlebb_deploy` |
| `DEPLOY_KNOWN_HOSTS` | Output of `ssh-keyscan <droplet IP>` |

Then delete the private key file from your computer.

### Day to day

```bash
cd /opt/mlebb
docker compose logs -f                   # watch the bot's output
docker compose up -d --force-recreate    # restart and reload .env after editing it
```

To roll back, open an earlier successful run in the **Actions** tab and choose **Re-run all jobs**:
it redeploys that run's exact build.

## Commands

All commands below (except `bb.ping` and `bb.help`) are restricted — see `src/index.ts`:
- Admin user IDs (`ADMIN_IDS`) can run everything. `bb.if` and `bb.nif` are admin-only.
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
- `bb.if` — DMs the season intent form to every active player in the database.
- `bb.nif` — posts the season intent form to a specific channel.
