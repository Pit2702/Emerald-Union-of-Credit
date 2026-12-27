# Database setup

The EUC Core keeps every bank record in one PostgreSQL database: members, accounts, the ledger, cards, credit, corporations, notes, cheques and statements. The web pages and the in-game computers never connect to PostgreSQL themselves. They call the Core, and the Core is the only program that talks to the database. So every browser and every game computer shares the same data.

PostgreSQL 14 or later is needed. Use one PostgreSQL server for the whole bank.

## Settings

The Core reads `core/.env` on start (copy it from `core/.env.example`). The file has one `KEY=VALUE` line per setting. Real environment variables override the file. Keep `.env` out of git; it is already in `.gitignore`.

| Setting | Needed | What it is |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL address: `postgres://USER:PASSWORD@HOST:PORT/DATABASE` |
| `EUC_SECRET` | yes | A random string of 32 characters or more. It protects card numbers, PINs and note and cheque codes. |
| `NODE_ENV` | no | Set `production` on a real server. |
| `PORT`, `HOST` | no | Where the Core listens. Defaults: port `3000`, host `0.0.0.0`. |
| `WEB_URL` | no | Public address of the Core, for example `https://bank.example.com`. |
| `COOKIE_SECURE` | no | `true` sends the session cookie over HTTPS only. Default: `true` when `NODE_ENV=production`. |
| `RESEND_API_KEY`, `EMAIL_FROM` | no | Email copies of member notices through Resend. |
| `SESSION_TTL_SEC`, `PAIR_TTL_SEC`, `STATEMENT_DAY` | no | Session life, pairing code life, and the statement day of the month. |

Make `EUC_SECRET` with a random tool, for example `openssl rand -hex 32` or `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Keep a safe copy. Do not change it after go-live: card data, PINs and note codes can no longer be read without it.

If the password in `DATABASE_URL` has special characters (`@`, `:`, `/`, `?`, `#`), percent-encode them. For example, `@` becomes `%40`. A password with only letters and numbers needs no change. If your PostgreSQL server needs TLS, add `?sslmode=require` to the end of the address.

The Core creates its tables and seed rows (tiers and general ledger accounts) on each start. No manual SQL is needed for the tables.

## Option A: Docker Compose (recommended for 24/7)

This starts PostgreSQL 17 and the Core together. PostgreSQL data lives in a named Docker volume `euc-db`, so it stays when you restart or rebuild the containers.

1. Go to `core/` and copy the example file:

   ```
   cd core
   cp .env.example .env
   ```

2. Edit `core/.env`:
   - `POSTGRES_PASSWORD`: the password for the `euc` database user. Docker Compose uses it for both containers.
   - `EUC_SECRET`: 32 characters or more.
   - `WEB_URL`: your public HTTPS address.
   - `COOKIE_SECURE=true`.

   Docker Compose builds `DATABASE_URL` for the app container itself (`postgres://euc:POSTGRES_PASSWORD@db:5432/euc`). Do not set `DATABASE_URL` to `localhost` in this mode: inside Docker the database host is `db`.

3. Start the database and the Core:

   ```
   docker compose up -d --build
   ```

4. Check the logs:

   ```
   docker compose logs app
   ```

   Look for `Database: PostgreSQL at db:5432/euc` and `EUC Core listening on 0.0.0.0:3000`.

5. Create the first staff account:

   ```
   docker compose exec app node dist/scripts/create-staff.js manager <password> manager
   ```

   The command prints a two-step (TOTP) secret and an authenticator link. Save them. Staff sign-in always needs a 6-digit code from that secret.

6. Open your bank address and sign in at `/staff`. Members open their own accounts at `/`.

The app listens on `127.0.0.1:3000` on the server. Put a reverse proxy with HTTPS in front of it. Open port 5432 only inside the Docker network, not to the internet.

To stop: `docker compose down`. To stop and keep all data: no extra step. `docker compose down -v` deletes the database volume and all records.

## Option B: your own PostgreSQL server

Use this when you already run PostgreSQL, or when your hosting provider gives you a managed PostgreSQL database.

1. On your PostgreSQL server, make a role and a database (run as a PostgreSQL admin):

   ```sql
   CREATE ROLE euc WITH LOGIN PASSWORD 'choose-a-strong-password';
   CREATE DATABASE euc OWNER euc;
   ```

2. In `core/.env` set at least:

   ```
   NODE_ENV=production
   PORT=3000
   HOST=0.0.0.0
   DATABASE_URL=postgres://euc:choose-a-strong-password@127.0.0.1:5432/euc
   EUC_SECRET=put-a-random-string-of-32-or-more-characters-here
   COOKIE_SECURE=true
   WEB_URL=https://bank.example.com
   ```

   For a managed database, use the host, port, database and user from your provider. Add `?sslmode=require` when the provider needs TLS. Allow the bank server's IP address in the provider firewall.

3. Build and start the Core from the `core/` folder:

   ```
   npm ci
   npm run build
   npm start
   ```

   `npm start` runs `node dist/src/server.js`. Run it from `core/` so the Core finds `.env` and `web/`. Keep it running 24/7 with a service manager such as systemd or pm2.

4. Check the start log: `Database: PostgreSQL at <host>:<port>/euc`.

5. Create the first staff account:

   ```
   npm run staff:create -- manager <password> manager
   ```

   Save the TOTP secret it prints.

6. Open your bank address, sign in at `/staff`, and tell players to open accounts at `/`.

Notes:
- The database user needs full rights on its own database (`CREATE`, `INSERT`, `UPDATE`, `DELETE`). The Core does not create the database itself.
- The Core opens a small connection pool (10 connections by default). A shared or managed server needs enough free connections.
- Keep PostgreSQL on localhost or a private network. Do not open port 5432 to the internet.

## Check that the connection works

- `curl https://bank.example.com/health` returns `{ "ok": true, ... }` with the version.
- The Core log shows `Database: PostgreSQL at ...`, not `local file database`.
- `npm run staff:create -- ...` prints `Database: PostgreSQL at ...`.
- `/v1/public/stats` shows member and account counts from the database.
- Sign in on the web, send a transfer, then read the same history from a game computer or with `Authorization: Bearer <token>` on `/v1/me`. Both see the same data because both go through the Core.

## Local file database (no PostgreSQL)

For tests and local practice, `npm run dev` or `npm run dev:local` starts the same Core with `DATABASE_URL=pglite`. It keeps data in the folder `core/data/euc-db` (change it with `EUC_DATA_DIR`; `EUC_DATA_DIR=memory` keeps nothing). On the first start it makes the demo accounts `demo` / `demo-password-1`, `bob` / `bob-password-1` and staff `manager` / `manager-password-1` with a TOTP secret printed at start.

Only one Core process may use a local database folder. Stop the Core before you run `npm run staff:create` against the same folder. The local file database has no automatic import into PostgreSQL: a new PostgreSQL database starts empty. Use PostgreSQL for real money and 24/7 service.

## Backup and restore

Docker Compose:

```
cd core
sh scripts/backup.sh
```

The script writes `backups/euc-<UTC time>.sql.gz` and keeps the newest 14 files (`BACKUP_DIR` and `BACKUP_KEEP` change this). Run it from cron, for example `15 3 * * * cd /srv/euc/core && sh scripts/backup.sh`. It prints the restore command:

```
gunzip -c backups/euc-<time>.sql.gz | docker compose exec -T db psql -U euc -d euc
```

Your own PostgreSQL server:

```
pg_dump "postgres://euc:PASSWORD@HOST:5432/euc" | gzip > euc-$(date -u +%Y%m%d-%H%M%S).sql.gz
```

Restore into an empty database:

```
gunzip -c euc-<time>.sql.gz | psql "postgres://euc:PASSWORD@HOST:5432/euc"
```

Back up `EUC_SECRET` too, in a safe place away from the database. Without it, encrypted card numbers, PINs and note and cheque codes cannot be read.

## Tests against PostgreSQL (optional)

The normal test run uses an in-process PostgreSQL (PGlite) and needs no database server. You can also run the same tests against a real PostgreSQL database:

```
CREATE DATABASE euc_test OWNER euc;
```

```
cd core
TEST_DATABASE_URL=postgres://euc:PASSWORD@127.0.0.1:5432/euc_test npm test
```

The tests delete and rebuild the `public` schema of the test database on each test. Never point `TEST_DATABASE_URL` at your live bank database.

## Troubleshooting

| Message or problem | Cause and fix |
| --- | --- |
| `DATABASE_URL is required` | `NODE_ENV=production` is set but `DATABASE_URL` is empty. Put it in `core/.env` or in the environment of the service. |
| `EUC_SECRET must be at least 32 characters` | Set a longer `EUC_SECRET` in `core/.env`. |
| `password authentication failed for user "euc"` | Wrong password, role or database. Check `DATABASE_URL`. Percent-encode special characters in the password. |
| `ECONNREFUSED 127.0.0.1:5432` | PostgreSQL is not running, or the host or port is wrong. In Docker Compose the host is `db`, not `localhost`. |
| `database "euc" does not exist` | Create the database: `CREATE DATABASE euc OWNER euc;`. |
| `self-signed certificate` or TLS error | Add `?sslmode=require` (or the mode your provider asks for) to `DATABASE_URL`. |
| Docker says `Set POSTGRES_PASSWORD in .env` | Fill `POSTGRES_PASSWORD` in `core/.env`. |
| Demo accounts do not exist on PostgreSQL | Demo accounts are only made for the local file database. On PostgreSQL, create staff with `staff:create` and open members at `/`. |

## Moving from the local file database

There is no import script in this release. Start the PostgreSQL database empty, create the first staff accounts, and open new memberships. Keep the old `core/data/euc-db` folder as a read-only copy until you no longer need it.
