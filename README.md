<img src="assets/logos/03-open-globe.svg" alt="" width="80">

# FoxEscape

**English** · [한국어](README.ko.md) · [Operations guide](EXTRA.en.md)

A lightweight, self-hosted Firefox Sync server written in Go, with built-in account and device management.

Sync bookmarks, history and open tabs across your devices through your own server.

**Public beta** · Tested primarily with Firefox Desktop. Mobile support is experimental. Read the [security notes](SECURITY.md) and keep separate backups of important data.

Upgrading an existing installation? Start with [backups and upgrades](EXTRA.en.md#backups-and-upgrades).

Choose one deployment method · [Download and run](#standalone) · [Docker Compose](#docker-compose) · [Build from source](#build-from-source) · [Linux systemd](EXTRA.en.md#systemd)

## Docker Compose

1. Point a domain at a server with [Docker Compose](https://docs.docker.com/compose/install/) and make TCP ports 80 and 443 available.
2. Select **Code → Download ZIP** on GitHub. Extract the archive and open the folder containing `docker-compose.yml`.

```sh
cp .env.compose.example .env.compose
chmod 600 .env.compose
nano .env.compose
```

3. Replace `PUBLIC_URL=https://accounts.example.com` with your HTTPS origin. If you already have a reverse proxy, remove `COMPOSE_PROFILES=https` and forward to `http://foxescape:3030` on the same Docker network.
4. Save and start the service.

```sh
docker compose --env-file .env.compose up -d --build
docker compose --env-file .env.compose ps
```

5. Check that `/healthz` on your domain returns `{"ok":true}`. **On a new installation only**, generate a one-use code below and register the first administrator at `/admin` within 15 minutes. Restrict access until registration is complete. After that, the administrator adds accounts or approves signup requests.

```sh
docker compose --env-file .env.compose exec foxescape foxescape setup
```

## Standalone

### Download and run

Choose **one executable** from [GitHub Releases](https://github.com/andrewcell/FoxEscape/releases). The web UI and SQLite support are built in. You can run FoxEscape without Docker, Go or Node.js.

| Platform | [v0.1.0-beta.1](https://github.com/andrewcell/FoxEscape/releases/tag/v0.1.0-beta.1) |
| --- | --- |
| Windows | [x64](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/foxescape-windows-x64.exe) · [ARM64](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/foxescape-windows-arm64.exe) |
| macOS | [Apple Silicon and Intel](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/foxescape-macos-universal) |
| Linux | [x64](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/foxescape-linux-x64) · [ARM64](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/foxescape-linux-arm64) |

Verify the file against [SHA256SUMS](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/SHA256SUMS). Windows builds are unsigned and the macOS build is not notarized. Save it in a writable folder as `foxescape.exe` on Windows or `foxescape` on macOS and Linux. Open a terminal in that folder.

**For a public server**, [configure your HTTPS proxy and set `PUBLIC_URL`](EXTRA.en.md#2-set-the-environment) before the first registration. Keep that URL unchanged. For a local trial, run the commands below with the defaults.

**Windows PowerShell**

```powershell
.\foxescape.exe setup  # First installation only
.\foxescape.exe serve
```

**macOS and Linux**

```sh
chmod +x ./foxescape
./foxescape setup  # First installation only
./foxescape serve
```

Keep the terminal open. Within 15 minutes, enter the setup code at [http://127.0.0.1:3030/admin](http://127.0.0.1:3030/admin) locally or at `/admin` on your public domain. Restrict access until you register the first administrator.

The default database is `data/foxescape.sqlite` under the working directory. To restart, use the same folder and environment and run only the `serve` command. When upgrading, back up the data and replace only the executable.

### Build from source

On Linux, install Go 1.27.5+, a C compiler, Node.js 24.14+ and npm. Point your HTTPS reverse proxy to `http://127.0.0.1:3030` on the same server. From the folder containing `go.mod`, replace the example domain and run these commands.

```sh
npm ci --ignore-scripts --include=dev
CGO_ENABLED=1 npm run build
export PUBLIC_URL=https://accounts.example.com
export DATABASE_URL="sqlite:$HOME/foxescape-server/data/foxescape.sqlite"
./dist/foxescape setup  # First installation only
./dist/foxescape serve
```

Keep the terminal open and register at `/admin` with the code within 15 minutes. To restart, repeat both `export` commands and run `serve` only. [Linux and Windows instructions](EXTRA.en.md#standalone-server)

## Connect Firefox

- **Desktop** — In `about:config`, set the string `identity.fxaccounts.autoconfig.uri` to your `PUBLIC_URL`. Restart and sign in under **Settings → Sync**.
- **Android** — In Settings → About Firefox, tap the logo five times. Enter your `PUBLIC_URL` under Sync Debug → Custom Mozilla account server. Select Stop Firefox, reopen the app and choose **Use email instead**.
- **iOS** — Tap the app version five times in Settings and configure the custom account server under Advanced Account Settings. Physical device testing is pending.

Use `/settings` to manage devices and check storage usage. The QR code opens setup instructions.

## Storage and recovery

The default Compose volume is `foxescape-data`. See the [environment example](.env.compose.example) for PostgreSQL, MySQL, filesystem and S3 options.

- Back up the database and external files together. Keep the same volume and `DATABASE_URL` across upgrades. To reuse an existing volume, set `FOXESCAPE_VOLUME` to its actual name and `FOXESCAPE_VOLUME_EXTERNAL=true`.
- If all devices are lost, sign in with the original server address, email and password to restore data still on the server. **Losing the password prevents recovery of encrypted records.**

[Windows Group Policy guide in Korean](deploy/ad/README.md) · [Compose configuration](docker-compose.yml)

FoxEscape is an independent project unaffiliated with Mozilla. A project license has yet to be selected. See [third-party notices](THIRD_PARTY_NOTICES.md).
