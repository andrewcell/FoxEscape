# FoxEscape operations guide

[Quick start](README.md) · [한국어](EXTRA.md) · **English**

Before updating an existing server, read [Backups and upgrades](#backups-and-upgrades).

[Compose](#install-on-a-server) · [Standalone server](#standalone-server) · [systemd](#systemd) · [Administration](#administration) · [Devices](#my-account-and-devices) · [Desktop](#connect-firefox-desktop) · [Mobile](#mobile-email-sign-in) · [Storage](#sync-payload-storage) · [Recovery](#if-every-device-is-lost) · [Troubleshooting](#troubleshooting)

## Install on a server

The default configuration uses SQLite and automatic HTTPS. The Go binary includes the web interface and SQLite support.

### 1. Prepare a domain and server

- Install [Docker Engine and Compose](https://docs.docker.com/engine/install/ubuntu/) on your Linux server. Verify the installation with `docker compose version`.
- Replace `accounts.example.com` throughout this guide with your permanent hostname. Point its DNS A record at the public IPv4 address. If you publish an AAAA record, IPv6 must reach the same server.
- Forward TCP ports 80 and 443 if the server is behind a router. See [Existing proxy](#existing-proxy) if those ports are in use.
- **The first person to register becomes administrator.** Register at `/admin` or start registration from Firefox Sync settings. Restrict access to the entire site until you have claimed your account.

### 2. Download and configure

Select **Code → Download ZIP** on GitHub and extract the files on the server. To use Git, clone the URL from **Code → HTTPS**. Open the directory containing `docker-compose.yml`.

On the first installation only, copy the example settings.

```sh
cp .env.compose.example .env.compose
chmod 600 .env.compose
nano .env.compose
```

Change `PUBLIC_URL` to your HTTPS origin. Omit the trailing slash, paths and internal port. In nano press **Ctrl+O → Enter → Ctrl+X** to save and exit.

```dotenv
PUBLIC_URL=https://accounts.example.com
COMPOSE_PROFILES=https
DATABASE_URL=sqlite:/app/data/foxescape.sqlite
SYNC_STORAGE=db
```

### 3. Start and register

```sh
docker compose --env-file .env.compose up -d --build
docker compose --env-file .env.compose ps
```

1. Wait for `foxescape` to become healthy and `caddy` to start. [Caddy](https://caddyserver.com/docs/automatic-https) handles certificates.
2. Visit `https://accounts.example.com/healthz` using your domain. A response of `{"ok":true}` confirms database connectivity.
3. **On a new installation only**, run the command below on the server. Enter the setup code at `/admin` with your email and a password of at least 12 characters. The code is valid for 15 minutes and works once. Generating a new code invalidates the previous one. Keep it private.

   ```sh
   docker compose --env-file .env.compose exec foxescape foxescape setup
   ```

### Existing proxy

Remove `COMPOSE_PROFILES=https` from `.env.compose`. Connect your HTTPS proxy to the same Docker network and forward traffic to `http://foxescape:3030`. Preserve paths, query strings, Authorization and Sync headers. Allow uploads of at least 3 MB. Keep proxy login screens away from the API.

[Compose](docker-compose.yml) · [Environment example](.env.compose.example) · [Dockerfile](Dockerfile)

## Standalone server

Run FoxEscape directly on a Linux or Windows server without Docker or a service manager. The binary includes the web interface and database migrations. Node.js is only needed at build time.

These steps assume a **new SQLite installation**. If you are moving an existing server, [back it up first](#backups-and-upgrades) and keep its public URL, database path and storage settings. Stop any other FoxEscape instance using that database.

### 1. Prepare the binary

Install Go 1.27.5 or later, a C compiler, Node.js 24.14 or later and npm on the server. As a regular user, extract the source and run the commands for your platform from the folder containing `go.mod`. Keep the binary and data outside the source tree.

**Linux** (use `build-essential` on Debian or Ubuntu)

```sh
npm ci --ignore-scripts --include=dev
CGO_ENABLED=1 npm run build
install -d -m 700 "$HOME/foxescape-server"
install -m 755 dist/foxescape "$HOME/foxescape-server/foxescape"
```

**Windows PowerShell** (add MinGW-w64 `gcc` to PATH)

```powershell
npm ci --ignore-scripts --include=dev
$env:CGO_ENABLED = '1'
npm run build
New-Item -ItemType Directory -Force -Path "$HOME\foxescape-server" | Out-Null
Copy-Item -LiteralPath .\dist\foxescape.exe -Destination "$HOME\foxescape-server\foxescape.exe"
```

### 2. Set the environment

Replace `accounts.example.com` with your domain. Configure an HTTPS reverse proxy on the same server to forward all paths to `http://127.0.0.1:3030`. Restrict access until you register the administrator.

The binary does not load `.env` automatically. Apply these settings **each time you open a new terminal** and continue in that terminal.

**Linux**

```sh
cd "$HOME/foxescape-server"
export PUBLIC_URL=https://accounts.example.com
export HOST=127.0.0.1 PORT=3030
export DATABASE_URL="sqlite:$HOME/foxescape-server/data/foxescape.sqlite"
export SYNC_STORAGE=db
```

**Windows PowerShell**

```powershell
Set-Location "$HOME\foxescape-server"
$env:PUBLIC_URL = 'https://accounts.example.com'
$env:HOST = '127.0.0.1'
$env:PORT = '3030'
$env:DATABASE_URL = "sqlite:$HOME\foxescape-server\data\foxescape.sqlite"
$env:SYNC_STORAGE = 'db'
```

### 3. Create the first administrator and start the server

1. **On a new installation only**, run `./foxescape setup` on Linux or `.\foxescape.exe setup` on Windows. The one-use code expires after 15 minutes. Generating a new code invalidates the previous one.
2. Start the server with `./foxescape serve` on Linux or `.\foxescape.exe serve` on Windows. Keep the terminal open.
3. Open `https://accounts.example.com/healthz` in a browser and check for `{"ok":true}`. Visit `/admin` on the same domain and register with the code, your email and a password of at least 12 characters. Then [connect Firefox](#connect-firefox-desktop).

### 4. Restart and update

Press `Ctrl+C` to stop the server. To restart, apply the settings from step 2 and run only `serve`. Closing an SSH session can stop the server. For automatic startup on Linux, use [systemd](#systemd).

Before updating, stop the server and back up the `foxescape-server/data` directory and any external Sync files. Repeat step 1 with the new source to replace just the binary, then restart. **If an existing server asks you to create the first administrator**, stop it and verify that `DATABASE_URL` points to the original database file.

## systemd

Use the [service unit](deploy/systemd/foxescape.service) to run directly on a Linux server. These instructions assume a fresh Debian or Ubuntu installation. **For an existing server**, stop writes and back up the database and external objects first. Preserve the public origin, existing database and absolute filesystem storage path. Never run both the Compose service and the systemd service against the same database.

### 1. Install the binary

Prepare Go 1.27.5 or newer, a C compiler (`build-essential`), Node.js 24.14 or newer and npm on the server. Download the repository and run these commands from the folder containing `go.mod`. The binary embeds the web interface and runs without Node.js.

```sh
npm ci --ignore-scripts --include=dev
CGO_ENABLED=1 npm run build
sudo install -m 0755 dist/foxescape /usr/local/bin/foxescape
```

### 2. Create the service account and configure the server

Run these commands only on first installation. Copying the [example environment](deploy/systemd/foxescape.env.example) over an existing file can change your database connection.

```sh
sudo useradd --system --user-group --home-dir /var/lib/foxescape --no-create-home --shell /usr/sbin/nologin foxescape
sudo install -d -m 0750 /etc/foxescape
sudo install -m 0600 deploy/systemd/foxescape.env.example /etc/foxescape/foxescape.env
sudoedit /etc/foxescape/foxescape.env
```

Set `PUBLIC_URL` to your public HTTPS origin. Keep `HOST=127.0.0.1` and `PORT=3030` when the proxy runs on the same host. The [systemd state directory](https://man7.org/linux/man-pages/man5/systemd.exec.5.html) is `/var/lib/foxescape`. It holds the default `foxescape.sqlite` database and the `objects` directory when you select `SYNC_STORAGE=filesystem`.

### 3. Register the service and start it at boot

```sh
sudo install -m 0644 deploy/systemd/foxescape.service /etc/systemd/system/foxescape.service
sudo systemd-analyze verify /etc/systemd/system/foxescape.service
sudo systemctl daemon-reload
sudo systemctl enable --now foxescape.service
sudo systemctl status foxescape.service --no-pager
curl -fsS http://127.0.0.1:3030/healthz
```

Once you see `{"ok":true}`, point your HTTPS proxy to `127.0.0.1:3030`. For Caddy, replace the domain below, add this block to your Caddyfile and run `sudo systemctl reload caddy`.

```caddyfile
accounts.example.com {
    reverse_proxy 127.0.0.1:3030
}
```

Check `/healthz` on your domain. If setup appears on an existing server, stop the service and check the database path. **On a new installation only**, run the command below to generate a one-use setup code. Register the first administrator at `/admin` within 15 minutes. Restrict access until registration is complete.

```sh
sudo systemd-run --quiet --wait --pipe --collect \
  -p User=foxescape -p Group=foxescape -p WorkingDirectory=/var/lib/foxescape \
  -p EnvironmentFile=/etc/foxescape/foxescape.env /usr/local/bin/foxescape setup
```

### 4. Manage and update

- Read the logs with `sudo journalctl -u foxescape -n 100 --no-pager`.
- After editing the environment file, run `sudo systemctl restart foxescape`. After changing the unit file, run `sudo systemctl daemon-reload` before restarting.
- To stop the service and turn off automatic startup, run `sudo systemctl disable --now foxescape`.
- Back up the database and external objects together. Run the commands below from the updated source tree, keeping the environment file and state directory. If the unit changed, also repeat the install, verify and daemon-reload commands from step 3.

```sh
npm ci --ignore-scripts --include=dev
CGO_ENABLED=1 npm run build
sudo systemctl stop foxescape
sudo install -m 0755 dist/foxescape /usr/local/bin/foxescape
sudo systemctl start foxescape
curl -fsS http://127.0.0.1:3030/healthz
```

## Administration

Only the administrator sees **Manage accounts** in **My account**. When you enter your password in My account or while connecting Firefox Desktop, the server also verifies it for a separate administrator session. You can then open **Manage accounts** without typing the password again. This session ends when you sign out of My account or the linked web session expires, within one hour. Automatic Firefox sign-in alone still requires a password for administration.

You can also sign in directly at `/admin` in any browser for an independent one-hour session. Upgrades from a version without administrators assign the account with the earliest generation, breaking ties by UID. Check it beforehand with `SELECT email FROM users ORDER BY generation, uid LIMIT 1`.

- **Pending approval** lists signup requests. Email addresses are not verified, so check with the person before approving. Nobody can sign in or sync before approval. Requests expire after 14 days and at most 200 can wait at once. A repeat request for the same address keeps the original password. To change it, decline the request and have the person submit another. The server sends no email about approvals.
- **Add an account** creates an account that works immediately. Your browser converts the password into a credential and never sends the password itself. There is no way to change a password, so the user keeps the one you set. Anyone who knows it can decrypt that account’s synced data. If only the user should know the password, have them request an account instead.
- Review registration dates and active sessions, rename or disconnect devices, or revoke all Sync sessions for an account. Revocation ends web sessions linked to those devices and preserves stored records and independent administrator sessions.
### Command line

The first command approves a pending signup request. The second revokes Sync and web sessions and deletes any pending request for that address. Replace the email and run only the command you need.

```sh
docker compose --env-file .env.compose exec foxescape foxescape approve user@example.com
docker compose --env-file .env.compose exec foxescape foxescape revoke user@example.com
```

## My account and devices

Opening the server address (`/`), `/settings` or `/settings/clients` shows **My account**. A registered Firefox device can start a one-hour web session automatically. Other browsers require email and password. Signing in on the web does not connect a new device. Signing out pauses automatic web sign-in and leaves Sync active.

To connect a device or request an account, start sign-in from **Firefox Settings → Sync**. The `/connect` link opens setup instructions only. The Sync page waits for Firefox to respond over WebChannel before showing the sign-in form.

- Check your role, registration date and web session expiry. **Last server change** shows when your Sync data last changed on the server. A successful sync with no changes leaves this time unchanged.
- **Sync storage by collection** shows the number of unexpired records, payload size, share of total storage and the latest update among those records. Counts can differ from the number of items in Firefox. The dashboard keeps bookmark URLs and saved passwords out of the report.
- **This device** marks the Firefox session used for automatic sign-in. Signing in with an email and password leaves all devices unmarked. Each device’s Sync session expires independently of the web session. Device activity updates at most once per minute. The last six characters of a device ID help distinguish similar names. Renaming changes the server label.
- At `/connect_another_device`, scan the QR code or copy the link. Both contain only the public `/connect` setup address. Configure the new device and use the existing account. No further approval is needed.
- Disconnecting revokes that device’s Sync session, linked web sessions, OAuth grants and storage access. Other devices, server records and local copies remain available. To reconnect, sign out of Firefox and sign in again.

Choose Korean or English in the header. The first supported browser language is the default, with English as the fallback. The palette menu offers Skeuomorphic, Flat, Liquid Glass, Gingerbread, Cheetah and Australis themes. Gingerbread also rearranges **My account** into **Devices**, **Usage** and **Account** tabs. Select a device to rename or disconnect it. Refresh, Add a device and Sign out are under **Menu** in the header. Australis puts the same tabs at the top of the window and those actions under the **≡** button. On other pages, the back button beside the address opens My account. Cheetah shows the three views as an icon toolbar inside the window and the actions under **Menu** in the menu bar. Language and theme preferences stay in the current browser.

## Connect Firefox Desktop

1. Create a test profile in `about:profiles`. In that profile, set the string preference `identity.fxaccounts.autoconfig.uri` in `about:config` to `https://accounts.example.com`.
2. Restart Firefox. Open Settings → Sync, start sign-in and check the domain. Use the account you created above. Other users select **Request an account**, enter an email and a new password, and sign in from the same page once the administrator approves.
3. Repeat on another computer with the same account. Enable bookmark sync on both devices and try a test bookmark. Check `about:sync-log` for errors.

For Windows domain deployments, distribute [autoconfig.js](deploy/ad/autoconfig.js) and [firefox.cfg](deploy/ad/firefox.cfg) using the [Group Policy guide in Korean](deploy/ad/README.md). This sets the server address. Users still sign in with their FoxEscape account. AD authentication and SSO are unavailable.

### If every device is lost

Sign in from a new profile with your original server address, email and password. The browser recreates the keys and decrypts the records still on the server. You need neither an existing device nor another approval. The [Firefox test](test/firefox.ts) checks bookmark recovery after revoking every session and reopening the database.

The scheme, hostname and port are part of key derivation. Keep the original origin and password. **A database backup alone cannot decrypt records if you forget the password.** Unsynced changes, deleted records and expired data cannot be restored by signing in.

### If Sync turns off after restarting Firefox

Check `about:sync-log` for `Can't find any credentials in the login manager` and `error.login.reason.account`. Unlock the Firefox Primary Password if enabled. Start sign-in from Firefox Settings → Sync to restore the key with your original credentials. Restart and verify. If this repeats, check tools and policies that clear saved logins on exit.

## Mobile email sign-in

Mobile support is experimental. Scanning the setup QR code with a phone camera opens instructions. Native QR pairing is unavailable.

- **Android** — Open Settings → About Firefox, tap the logo five times, then go back to Sync Debug. Enter the HTTPS origin under Custom Mozilla account server. Leave Custom Sync server blank for discovery or enter `https://accounts.example.com/1.0/sync/1.5`. Choose Stop Firefox and reopen it. See [Mozilla’s Android instructions](https://support.mozilla.org/en-US/kb/how-set-firefox-sync-firefox-android).
- **iPhone and iPad** — Tap the app version five times in Settings. Under Advanced Account Settings, enable Use custom FxA content server if available, enter the HTTPS origin and restart. See [Mozilla’s mobile development guide](https://github.com/mozilla/fxa/blob/main/docs/pairing/README.md).
- Start Sync sign-in from the app and select **Use email instead**. Confirm the domain before entering credentials. Opening the website in a regular tab only gives access to web account management.

Android Firefox 162.0.2 completed sign-in, registration, Sync and disconnection on an HTTPS test server. If the app bridge registers late, the Android page reloads once before requesting credentials. If it still fails, check the origin, fully quit the app and retry. iOS protocol tests passed. A physical iOS device has yet to be tested.

## Sync payload storage

Choose `SYNC_STORAGE` in `.env.compose` and run `docker compose --env-file .env.compose up -d`. SQL retains accounts, tokens, record IDs and timestamps. New payloads and unfinished batches use the selected location.

| Mode | Location |
| --- | --- |
| `db` | Default. The same database as the accounts |
| `filesystem` | The `foxescape/` folder under `SYNC_STORAGE_PATH`, normally `/app/data/objects` |
| `s3` | A private bucket configured with `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` |

Mount custom filesystem paths on writable persistent storage. For S3 use HTTPS and a path-style endpoint. Create the bucket first and grant read, write and delete access only to the `foxescape/` prefix. Keep credentials out of Git.

Existing inline payloads remain readable. There is no bulk migration. Cleanup removes up to 500 unused objects per minute. Keep the same path or bucket and endpoint while objects exist. Back up external storage and the database together.

## Backups and upgrades

The Go server uses the existing database and Sync objects. Keep the same public origin and storage paths. In deployment scripts, change the command inside the container from `node admin.mjs` to `foxescape`.

Stop writes with `docker compose --env-file .env.compose stop`. Back up the entire SQLite volume or use SQLite’s online backup feature. Copying only the main file can miss WAL changes. Take a matching backup of any external database and objects. Protect and test your backups. Sync propagates deletions and expiration.

Keep `PUBLIC_URL` and `DATABASE_URL` unchanged, including the old SQLite filename. To reuse a Docker volume, set `FOXESCAPE_VOLUME` to its exact name and `FOXESCAPE_VOLUME_EXTERNAL=true`. Connect your domain to the `foxescape` service. An empty volume starts a new installation that requires a setup code.

Run these commands from the original folder after backing up. For ZIP installations replace the first command with extracting the new sources while retaining settings and data.

```sh
git pull --ff-only
docker compose --env-file .env.compose up -d --build
docker compose --env-file .env.compose ps
```

Updating from a version with invitations deletes unused invitation codes. Existing accounts and synced data are kept. Returning to the older version requires the database backup you made before updating.

Check `/healthz`, existing devices and storage usage. If setup reappears, stop the service and check the database and volume before issuing a code. Older volumes may end in `_fxa-data` and contain `fxa.sqlite`. **Avoid `down -v` because it can delete volumes.**

### Choose a database

| Database | Example `DATABASE_URL` |
| --- | --- |
| SQLite | `sqlite:/app/data/foxescape.sqlite` |
| PostgreSQL | `postgresql://foxescape:password@db-host:5432/foxescape` |
| MySQL | `mysql://foxescape:password@db-host:3306/foxescape` |

Run one SQLite instance. For PostgreSQL or MySQL use a dedicated database with schema privileges. URL-encode special characters in passwords and verify TLS certificates for remote connections. The [migration runner](database.go) maintains history in `foxescape_migrations`. Changing the URL does not move data. Preserve account IDs, generation, verifiers, storage owners and records together.

### Moving from syncstorage-rs

Keep the account database and origin. The external storage schema differs. Back up the old server and a current Firefox profile, remove the old `SYNC_TOKEN_BASE` override, then upload from the current profile to the empty built-in store. Verify with a second profile before switching other devices. Keep the original backup.

## Troubleshooting

- **Site unavailable** — Check DNS, firewall, TCP ports and certificate issuance.
- **Database error** — Check the database URL, privileges, volume and any original storage folder or bucket.
- **Wrong account server** — Check `identity.fxaccounts.autoconfig.uri`, restart Firefox and compare `sync_tokenserver_base_url` in `/.well-known/fxa-client-configuration` with your public origin.
- **Mobile login stalls** — Check HTTPS and reload once or restart the app and retry email sign-in.

Inspect recent logs with the following command. Redact email addresses, tokens, URL queries and request bodies before sharing.

```sh
docker compose --env-file .env.compose logs --tail=80
```

## Security and limitations

The [browser client](web/keys.ts) uses PBKDF2 and HKDF and wraps the Sync key for Firefox with JWE. The server stores an scrypt verifier. Trust in the server delivering the web client is essential. Encrypted bookmark contents cannot be read directly from storage. Emails, device names, collection names, record IDs, timestamps, payload sizes and some credentials remain visible. Encrypt disks and backups. FoxEscape does not provide whole-database encryption or automatic backups.

[Sync Storage](sync.go) implements [Storage 1.5](https://mozilla-services.readthedocs.io/en/latest/storage/apis-1.5.html) record operations, conditionals, pagination, expiration and batch commits. Sync sessions and mobile refresh tokens last up to 90 days, authorization codes two minutes, and access and storage tokens up to one hour. Push, send-tab, native QR pairing, password changes, two-factor authentication and per-user quotas are unavailable.
