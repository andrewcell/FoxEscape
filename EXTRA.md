# FoxEscape 상세 운영 가이드

[빠른 설치](README.ko.md) · **한국어** · [English](EXTRA.en.md)

이미 운영 중인 서버를 업데이트한다면 먼저 [백업과 업데이트](#백업과-업데이트)를 확인하세요.

[Compose](#서버에-설치) · [단독 실행](#단독-실행) · [systemd](#systemd) · [관리자](#관리자-페이지) · [기기 관리](#내-계정과-기기-관리) · [PC](#firefox-연결) · [모바일](#모바일-설정) · [저장소](#동기화-본문-저장소) · [복구](#모든-기기를-잃어버렸다면) · [문제 해결](#문제-해결)

## 서버에 설치

다음은 Linux 서버에 Docker Compose로 설치하는 방법입니다. 기본 설정은 SQLite와 자동 HTTPS를 사용합니다. Go 실행 파일에 웹 화면이 포함되어 있어 별도 런타임을 설치할 필요가 없습니다.

### 1. 준비하기

- [Docker와 Compose](https://docs.docker.com/engine/install/ubuntu/)가 설치된 서버에서 `docker compose version`을 실행해 버전이 표시되는지 확인하세요.
- 사용할 도메인을 하나 정합니다. 아래의 `accounts.example.com`은 예시입니다. DNS 관리 화면에서 해당 이름의 A 레코드를 서버 공인 IPv4 주소로 지정하세요. AAAA 레코드가 있다면 IPv6도 같은 서버로 연결돼야 합니다.
- 서버로 들어오는 TCP 80과 443을 사용합니다. 공유기가 있다면 두 포트를 서버로 전달하세요. **첫 가입자가 관리자입니다.** `/admin` 또는 Firefox 동기화 설정에서 첫 계정을 만들 수 있으므로 관리자 등록이 끝날 때까지 서버 전체에 대한 접근을 제한하세요. 이미 이 포트를 쓰는 프록시가 있다면 [기존 프록시 사용](#기존-프록시-사용)을 확인하세요.
- **기존 설치라면 먼저 [백업과 업데이트](#백업과-업데이트)을 읽으세요.** 빈 볼륨으로 새로 설치하면 기존 계정과 기록이 나타나지 않습니다.

### 2. 파일과 주소 준비하기

GitHub에서 **Code → Download ZIP**을 선택하고 서버에서 압축을 푸세요. Git을 쓴다면 **Code → HTTPS**에서 복사한 주소로 저장소를 복제하세요. `docker-compose.yml`이 있는 폴더로 이동합니다.

처음 설치할 때만 예시 파일을 복사하세요.

```sh
cp .env.compose.example .env.compose
chmod 600 .env.compose
nano .env.compose
```

`PUBLIC_URL`을 본인 주소로 바꾸세요. 끝에 `/`, `/admin`, `:3030`을 붙이지 마세요. 다른 줄은 그대로 두면 됩니다. nano에서 **Ctrl+O → Enter → Ctrl+X**를 눌러 저장하고 나옵니다.

```dotenv
PUBLIC_URL=https://accounts.example.com
COMPOSE_PROFILES=https
DATABASE_URL=sqlite:/app/data/foxescape.sqlite
SYNC_STORAGE=db
```

### 3. 실행하고 첫 계정 만들기

```sh
docker compose --env-file .env.compose up -d --build
docker compose --env-file .env.compose ps
```

1. `foxescape`가 `healthy`가 되고 `caddy`가 실행 중인지 확인하세요. [Caddy](https://caddyserver.com/docs/automatic-https)가 인증서를 발급하고 갱신합니다.
2. 브라우저에서 `https://accounts.example.com/healthz`를 엽니다. 주소는 본인 도메인으로 바꾸세요. `{"ok":true}`가 보이면 서버가 DB에 연결된 것입니다.
3. **신규 설치에서만** 서버 터미널에서 아래 명령으로 초기 설정 코드를 발급하세요. `/admin`에 이메일, 12자 이상 비밀번호와 코드를 입력하세요. 코드는 15분간 한 번만 쓸 수 있으며 재발급하면 이전 코드는 무효가 됩니다. 코드가 노출되지 않도록 주의하세요.

   ```sh
   docker compose --env-file .env.compose exec foxescape foxescape setup
   ```

4. 아래 순서로 Firefox를 연결합니다. 다른 사람에게 계정을 만들어 주려면 [관리자 페이지](#관리자-페이지)에서 계정을 추가하거나 가입 신청을 승인하세요.

### 기존 프록시 사용

`.env.compose`에서 `COMPOSE_PROFILES=https` 줄을 지우면 앱만 실행됩니다. 프록시를 같은 Docker 네트워크에 연결해 `http://foxescape:3030`으로 전달하세요. 외부에는 HTTPS로 공개하고 요청 경로, 쿼리, Authorization과 Sync 헤더를 보존하세요. 업로드 제한은 3 MB 이상으로 설정하고 API 앞에 별도 로그인 화면을 두지 마세요.

[Compose 구성](docker-compose.yml) · [환경 변수 예시](.env.compose.example) · [Dockerfile](Dockerfile)

## 단독 실행

Linux나 Windows 서버에서 Docker나 서비스 등록 없이 FoxEscape를 직접 실행할 수 있습니다. 웹 화면과 DB 마이그레이션이 실행 파일에 포함되어 있어 빌드 후에는 Node.js가 필요 없습니다.

아래는 **새 서버에서 SQLite를 쓰는 경우**입니다. 기존 서버를 옮긴다면 [먼저 백업](#백업과-업데이트)하고 기존 주소와 DB 경로, 저장소 설정을 유지하세요. 같은 DB를 쓰는 다른 FoxEscape 서버는 중지하세요.

### 1. 실행 파일 준비

서버에 Go 1.27.5 이상, C 컴파일러, Node.js 24.14 이상과 npm을 준비하세요. 일반 사용자 계정으로 소스 압축을 풀고 `go.mod`가 있는 폴더에서 운영체제에 맞는 명령을 실행합니다. 실행 파일과 데이터는 소스 폴더 밖에 둡니다.

**Linux** (Debian·Ubuntu에서는 `build-essential` 사용)

```sh
npm ci --ignore-scripts --include=dev
CGO_ENABLED=1 npm run build
install -d -m 700 "$HOME/foxescape-server"
install -m 755 dist/foxescape "$HOME/foxescape-server/foxescape"
```

**Windows PowerShell** (MinGW-w64의 `gcc`를 PATH에 추가)

```powershell
npm ci --ignore-scripts --include=dev
$env:CGO_ENABLED = '1'
npm run build
New-Item -ItemType Directory -Force -Path "$HOME\foxescape-server" | Out-Null
Copy-Item -LiteralPath .\dist\foxescape.exe -Destination "$HOME\foxescape-server\foxescape.exe"
```

### 2. 실행 환경 설정

`accounts.example.com`을 실제 도메인으로 바꾸세요. 같은 서버의 HTTPS 리버스 프록시에서 모든 경로를 `http://127.0.0.1:3030`으로 전달합니다. 관리자 등록을 마칠 때까지 외부 접근을 제한하세요.

실행 파일은 `.env`를 자동으로 읽지 않습니다. **새 터미널을 열 때마다** 아래 설정을 적용하고 같은 터미널에서 다음 단계로 진행하세요.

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

### 3. 첫 관리자 등록과 서버 시작

1. **신규 설치에서만** `./foxescape setup`을 실행하세요. Windows에서는 `.\foxescape.exe setup`을 사용합니다. 출력된 일회용 코드는 15분간 유효하며 재발급하면 이전 코드는 만료됩니다.
2. Linux에서는 `./foxescape serve`, Windows에서는 `.\foxescape.exe serve`로 서버를 시작하고 터미널을 열어 두세요.
3. 브라우저에서 `https://accounts.example.com/healthz`를 열어 `{"ok":true}`를 확인하세요. 같은 도메인의 `/admin`에서 코드와 이메일, 12자 이상의 비밀번호로 관리자를 등록한 뒤 [Firefox를 연결](#firefox-연결)하세요.

### 4. 재시작과 업데이트

`Ctrl+C`로 종료합니다. 재시작할 때는 2단계 설정을 적용하고 `serve`만 실행하세요. SSH 연결이 끊기면 서버가 종료될 수 있습니다. Linux에서 부팅 시 자동으로 시작하려면 [systemd](#systemd)를 사용하세요.

업데이트할 때는 서버를 중지하고 `foxescape-server/data` 폴더와 별도로 저장한 동기화 파일을 백업하세요. 새 소스에서 1단계를 반복해 실행 파일만 교체한 뒤 재시작하세요. **기존 서버에 첫 관리자 등록 화면이 뜨면** 서버를 중지하고 `DATABASE_URL`이 기존 DB 파일을 가리키는지 먼저 확인하세요.

## systemd

Linux 서버에서 Docker 없이 [서비스 파일](deploy/systemd/foxescape.service)로 실행할 수 있습니다. 아래는 Debian·Ubuntu 신규 설치 기준입니다. **기존 서버를 옮길 때는** 먼저 쓰기를 중단하고 DB와 외부 파일을 백업하세요. 기존 서버 주소와 DB를 그대로 사용하고, 파일 저장소는 절대 경로도 유지해야 합니다. 같은 DB에 Compose와 systemd 서버를 동시에 실행하지 마세요.

### 1. 실행 파일 설치

서버에 Go 1.27.5 이상, C 컴파일러(`build-essential`), Node.js 24.14 이상과 npm을 준비합니다. 서버에서 저장소를 내려받고 `go.mod`가 있는 폴더에서 실행하세요. 웹 화면이 실행 파일에 포함되므로 실행 중에는 Node.js가 필요 없습니다.

```sh
npm ci --ignore-scripts --include=dev
CGO_ENABLED=1 npm run build
sudo install -m 0755 dist/foxescape /usr/local/bin/foxescape
```

### 2. 서비스 계정과 환경 설정

다음 명령은 처음 설치할 때만 실행하세요. 기존 [환경 파일](deploy/systemd/foxescape.env.example)을 덮어쓰면 DB 연결 설정이 바뀔 수 있습니다.

```sh
sudo useradd --system --user-group --home-dir /var/lib/foxescape --no-create-home --shell /usr/sbin/nologin foxescape
sudo install -d -m 0750 /etc/foxescape
sudo install -m 0600 deploy/systemd/foxescape.env.example /etc/foxescape/foxescape.env
sudoedit /etc/foxescape/foxescape.env
```

`PUBLIC_URL`을 본인 도메인의 HTTPS 주소로 바꿉니다. 프록시가 같은 서버에 있다면 `HOST=127.0.0.1`과 `PORT=3030`을 유지하세요. [systemd가 관리하는 저장 폴더](https://man7.org/linux/man-pages/man5/systemd.exec.5.html)는 `/var/lib/foxescape`입니다. 기본 DB는 그 안의 `foxescape.sqlite`입니다. 폴더 저장소는 `SYNC_STORAGE=filesystem`으로 설정하면 같은 디렉터리의 `objects`를 사용합니다.

### 3. 등록하고 부팅 시 자동 실행

```sh
sudo install -m 0644 deploy/systemd/foxescape.service /etc/systemd/system/foxescape.service
sudo systemd-analyze verify /etc/systemd/system/foxescape.service
sudo systemctl daemon-reload
sudo systemctl enable --now foxescape.service
sudo systemctl status foxescape.service --no-pager
curl -fsS http://127.0.0.1:3030/healthz
```

`{"ok":true}`가 나오면 같은 서버의 HTTPS 프록시를 `127.0.0.1:3030`으로 연결합니다. Caddy를 사용한다면 아래 예시의 도메인을 바꿔 Caddyfile에 추가하고 `sudo systemctl reload caddy`를 실행하세요.

```caddyfile
accounts.example.com {
    reverse_proxy 127.0.0.1:3030
}
```

본인 도메인의 `/healthz`를 확인하세요. 기존 서버에서 처음 가입하는 화면이 뜨면 서비스를 중지하고 DB 경로를 확인하세요. **신규 설치에서만** 아래 명령으로 초기 설정 코드를 발급한 뒤 15분 안에 `/admin`에서 첫 관리자를 등록하세요. 등록 전까지 접근을 제한하세요.

```sh
sudo systemd-run --quiet --wait --pipe --collect \
  -p User=foxescape -p Group=foxescape -p WorkingDirectory=/var/lib/foxescape \
  -p EnvironmentFile=/etc/foxescape/foxescape.env /usr/local/bin/foxescape setup
```

### 4. 관리와 업데이트

- 로그는 `sudo journalctl -u foxescape -n 100 --no-pager`로 확인합니다.
- 환경 파일을 수정하면 `sudo systemctl restart foxescape`를 실행하세요. 서비스 파일도 수정했다면 먼저 `sudo systemctl daemon-reload`를 실행하세요.
- 서비스를 중지하고 부팅 시 자동 실행을 해제하려면 `sudo systemctl disable --now foxescape`를 실행합니다.
- 업데이트 전 DB와 외부 파일을 함께 백업하세요. 새 소스에서 아래 명령을 실행하고 환경 파일과 저장 폴더를 유지하세요. 서비스 파일이 바뀌었다면 3단계의 설치, 검증, 다시 불러오기 명령도 실행합니다.

```sh
npm ci --ignore-scripts --include=dev
CGO_ENABLED=1 npm run build
sudo systemctl stop foxescape
sudo install -m 0755 dist/foxescape /usr/local/bin/foxescape
sudo systemctl start foxescape
curl -fsS http://127.0.0.1:3030/healthz
```

## 관리자 페이지

- **내 계정**에서 **계정 관리** 링크는 관리자에게만 보입니다. 내 계정에 로그인하거나 데스크톱 Firefox를 연결할 때 비밀번호를 입력하면 서버가 관리자 인증도 별도로 처리합니다. 이후 비밀번호를 다시 입력하지 않고 계정 관리를 열 수 있습니다. 이 관리자 세션은 최대 1시간 유지되며 내 계정에서 로그아웃하거나 연결된 웹 세션이 만료되면 종료됩니다. Firefox 자동 로그인만 한 경우에는 관리자 비밀번호를 한 번 입력해야 합니다.
- `/admin`은 Firefox 동기화 설정 없이 사용할 수 있습니다. 처음 가입하면 관리 화면이 열립니다. 이 주소에서 직접 로그인하면 독립적인 관리자 세션이 1시간 동안 유지됩니다.
- **승인 대기**에 가입 신청이 표시됩니다. 이메일 주소는 인증되지 않으므로 본인이 신청한 것이 맞는지 직접 확인한 뒤 승인하세요. 승인 전에는 로그인하거나 동기화할 수 없습니다. 신청은 14일 뒤 자동으로 삭제되며 최대 200건까지 대기할 수 있습니다. 대기 중인 이메일로 다시 신청해도 처음 신청한 비밀번호가 유지됩니다. 비밀번호를 바꾸려면 신청을 거절한 뒤 다시 신청하게 하세요.
- **계정 추가**에서 이메일과 비밀번호를 정하면 승인 없이 바로 쓸 수 있는 계정이 만들어집니다. 비밀번호는 브라우저에서 인증값으로 변환되며 서버로 전송되지 않습니다. 비밀번호를 변경하는 기능이 없으므로 관리자가 정한 비밀번호를 계속 사용합니다. 비밀번호를 아는 사람은 그 계정의 동기화 데이터를 복호화할 수 있으니, 본인만 비밀번호를 알아야 한다면 가입 신청을 이용하게 하세요.
- **계정 관리**에서 가입 시각과 동기화 세션 수를 확인합니다. **기기 관리**에서 계정별 기기를 조회하고 이름을 바꾸거나 특정 기기만 연결 해제할 수 있습니다. **전체 세션 종료**는 해당 계정의 모든 Firefox 동기화 세션과 연결된 웹 세션을 종료하고 관련 토큰을 회수합니다. 저장된 데이터와 독립적인 관리자 세션은 유지되며 사용자는 다시 로그인할 수 있습니다.
- 관리자 기능이 없던 초기 버전에서 업그레이드할 때만 `generation` 값이 가장 작은 계정이 관리자가 됩니다. 값이 같으면 UID 오름차순으로 첫 계정을 선택합니다. 업데이트 전에 `SELECT email FROM users ORDER BY generation, uid LIMIT 1`로 대상 계정을 확인하세요.

### 명령줄에서 사용자 관리

첫 번째 명령은 대기 중인 가입 신청을 승인합니다. 두 번째 명령은 해당 사용자의 동기화 세션과 관리자·사용자 웹 세션을 종료하고 대기 중인 가입 신청도 삭제합니다. 이메일을 바꾸고 필요한 명령만 실행하세요.

```sh
docker compose --env-file .env.compose exec foxescape foxescape approve user@example.com
docker compose --env-file .env.compose exec foxescape foxescape revoke user@example.com
```

## 내 계정과 기기 관리

- 서버 기본 주소(`/`), `/settings`, `/settings/clients`를 열면 **내 계정**이 표시됩니다. 서버가 Firefox의 유효한 등록 기기 세션을 확인하면 1시간짜리 웹 세션을 발급합니다. 다른 브라우저에서는 이메일과 비밀번호로 로그인하세요. 웹 로그인만으로는 새 기기가 연결되지 않습니다.
- 기기를 연결하거나 가입을 신청하려면 **Firefox 설정 → 동기화**에서 로그인을 시작하세요. `/connect`는 설정 안내만 보여 줍니다. 동기화 화면에서는 Firefox가 WebChannel로 응답해야 로그인 양식이 표시됩니다. 동기화 키가 없거나 잠겨 있으면 복구 또는 잠금 해제 방법을 안내합니다.
- 웹에서 직접 로그아웃하면 해당 브라우저의 자동 로그인을 중지합니다. 다시 로그인하면 해제됩니다. 웹 로그아웃만으로는 동기화가 종료되지 않습니다.
- 상단에서 계정 권한, 가입일, 웹 로그인 만료 시각을 확인하세요. **서버 데이터 변경**은 이 계정의 동기화 데이터가 서버에서 마지막으로 변경된 시각입니다. 변경 없이 동기화가 끝나면 이 시각은 그대로입니다.
- **동기화 항목별 사용량**은 만료되지 않은 레코드의 수, 본문 용량, 전체 용량에서 차지하는 비율과 가장 최근에 변경된 레코드의 시각을 보여 줍니다. 레코드 수는 브라우저에 보이는 항목 수와 다를 수 있습니다. 북마크 주소나 저장된 비밀번호 같은 내용은 표시하지 않습니다.
- Firefox로 자동 로그인하면 해당 세션에 연결된 기기에 **이 기기**가 표시됩니다. 이메일과 비밀번호로 로그인하면 이 표시가 없습니다. 기기별 동기화 인증 만료 시각은 웹 로그인 만료 시각과 별개입니다.
- **기기 추가**(`/connect_another_device`)에서 QR 코드를 스캔하거나 링크를 복사해 새 기기에서 여세요. QR은 브라우저에서 생성하며 공개 설정 주소(`/connect`)만 포함합니다. 기존 기기에서는 추가 인증이 필요 없습니다. 새 PC는 서버를 설정한 뒤 기존 계정으로 로그인하고 필요하면 기기 이름을 지정하세요. 다시 승인받을 필요는 없습니다.
- **연결된 기기**에는 실제 등록된 Firefox 세션이 최근 접속 순으로 표시됩니다. 접속 시각은 인증된 요청을 기준으로 약 1분 간격으로 갱신합니다. 기기 이름 옆 식별자의 마지막 여섯 글자로 같은 이름의 기기를 구분할 수 있습니다. **이름 변경**은 서버에 표시되는 이름을 바꿉니다.
- **연결 해제**는 해당 기기의 동기화 세션과 그 세션에서 발급한 웹 로그인, OAuth 토큰 및 내장 저장소 접근 권한을 종료합니다. 다른 기기와 서버의 동기화 기록, 해당 PC에 이미 내려받은 자료는 유지됩니다. 다시 연결하려면 해당 Firefox에서 로그아웃한 뒤 로그인하세요.

웹 화면은 브라우저의 언어 목록에서 한국어와 영어 중 먼저 나오는 언어를 사용합니다. 둘 다 없으면 영어로 표시합니다. 화면 상단에서 **한국어** 또는 **English**를 선택하면 새로고침 없이 바뀌고 해당 브라우저에 선택이 저장됩니다.

언어 메뉴 옆의 팔레트에서 화면 테마를 선택할 수 있습니다. 기본 **스큐어모피즘**은 입체적인 조작부를, **Flat**은 얇은 글꼴과 평면 목록을, **Liquid Glass**는 반투명 패널을, **진저브레드**는 검은 목록과 회색 제목 표시줄, 누르면 주황색으로 바뀌는 버튼을, **치타**는 가는 줄무늬 창과 파란 젤리 모양 버튼을, **오스트랄리스**는 둥근 탭과 주소창이 있는 브라우저 모양 화면을 사용합니다. 진저브레드에서는 **내 계정**의 배치도 달라집니다. 내용이 **기기**, **사용량**, **계정 정보** 탭으로 나뉘고, 기기를 누르면 이름 변경과 연결 해제가 있는 창이 열립니다. 새로고침, 기기 추가, 로그아웃은 상단 **메뉴** 버튼에 있습니다. 오스트랄리스에서도 같은 세 탭이 화면 맨 위에 표시되고, 새로고침, 기기 추가, 로그아웃은 오른쪽 **≡** 버튼에 있습니다. 다른 화면에서는 주소창 옆 뒤로 버튼을 누르면 내 계정으로 돌아갑니다. 치타에서는 세 항목이 창 안의 아이콘 도구 모음으로, 나머지 동작은 상단 메뉴 막대의 **메뉴**로 표시됩니다. 테마 선택은 해당 브라우저에 저장되며 다른 기기로 동기화되지 않습니다.

## Firefox 연결

1. 처음에는 `about:profiles`로 새 테스트 프로필을 만드세요. 해당 프로필의 `about:config`에서 `identity.fxaccounts.autoconfig.uri` 문자열을 `https://accounts.example.com`으로 설정합니다.
2. Firefox를 재시작한 후 설정 → 동기화에서 로그인을 시작합니다. 유효한 자체 서버 도메인인지 확인하고 관리자 페이지에서 만든 계정으로 로그인합니다. 첫 계정이 없다면 초기 설정 코드를 발급받고 **가입하고 동기화**로 관리자 계정을 만들 수도 있습니다. 이후 사용자는 **가입 신청**을 선택하고 이메일과 새 비밀번호를 입력합니다. 관리자가 승인하면 같은 화면에서 로그인합니다.
3. 다른 PC에도 같은 계정 서버 주소를 설정하고 기존 계정으로 로그인합니다. 양쪽에서 북마크 동기화를 켜고 시험용 북마크가 전달되는지 확인합니다. 문제가 있으면 `about:sync-log`를 확인하세요.

**주소와 비밀번호를 보존하세요.** 프로토콜, 도메인, 포트가 인증값과 키 생성에 사용됩니다. 가입 후 원점을 바꾸면 기존 로그인이 실패합니다. 비밀번호 복구나 재설정 기능은 없습니다. 별도의 SMTP 서버나 이메일 소유 확인 절차가 없어 승인 여부도 이메일로 알리지 않습니다.

### 모든 기기를 잃어버렸다면

새 Firefox 프로필에 원래 서버 주소를 지정하고 **기존 계정으로 로그인**하세요. 다른 기기나 관리자의 승인은 필요 없습니다. 서버에 계정과 동기화 데이터가 남아 있으면 브라우저가 원래 주소, 이메일, 비밀번호를 사용해 키를 다시 생성하고 기록을 복호화합니다.

모든 기기 세션을 해제하고 서버를 재시작한 뒤 새 프로필로 북마크를 복원하는 과정을 [Firefox 통합 테스트](test/firefox.ts)에서 확인했습니다. 서버에 올라가지 않은 변경 사항이나 삭제·만료된 기록은 이 방법으로 복구할 수 없습니다. **비밀번호를 잊으면 서버 백업만으로 암호화된 기록을 복구할 수 없습니다.**

### 재시작 후 계정 이메일이 보이는데 동기화가 꺼질 때

Firefox는 [계정 세션과 동기화 키를 별도로 저장합니다](https://searchfox.org/firefox-main/source/services/fxaccounts/FxAccountsCommon.sys.mjs). `about:sync-log`에 `Can't find any credentials in the login manager`와 `unlockAndVerifyAuthState re-fetched credentials and is returning: error.login.reason.account`가 함께 나오면 Firefox가 로컬 로그인 관리자에서 키를 찾지 못한 상태입니다.

1. Firefox 기본 비밀번호를 사용 중이면 먼저 잠금을 해제하세요. 기존 프로필과 서버 데이터는 그대로 두세요.
2. Firefox 설정 → 동기화에서 로그인을 시작하세요. **동기화 키 복구**가 표시되면 가입할 때 쓴 이메일과 비밀번호를 입력하세요. 브라우저에서 같은 키를 다시 생성합니다.
3. 동기화가 완료되면 Firefox를 종료하고 다시 열어 확인하세요. 매번 반복되면 종료 시 로그인 데이터를 정리하는 프로그램이나 조직 정책을 확인하세요. 새 테스트 프로필에서도 같은 현상이 있는지 비교하면 원인을 좁힐 수 있습니다.

## 모바일 설정

**모바일 동기화는 실험 기능입니다.** 휴대폰 기본 카메라로 기기 추가 QR을 스캔하면 서버 주소를 복사할 수 있는 안내 페이지가 열립니다. QR 페어링은 지원하지 않습니다. 웹에서 기기를 관리하려면 `/settings`를 여세요.

- **Android** — Firefox 설정 → Firefox 정보에서 로고를 다섯 번 누르고 설정으로 돌아갑니다. Sync Debug의 Custom Mozilla account server에 `https://accounts.example.com`을 입력합니다. Custom Sync server를 비워 두면 자동 검색합니다. 수동으로 지정할 때는 `https://accounts.example.com/1.0/sync/1.5`를 사용합니다. Stop Firefox를 누르고 앱을 다시 시작합니다. [Mozilla Android 안내](https://support.mozilla.org/en-US/kb/how-set-firefox-sync-firefox-android)
- **iPhone·iPad** — 설정에서 앱 버전을 다섯 번 누르세요. Advanced Account Settings → Use custom FxA content server가 있으면 켜고 계정 서버의 HTTPS 주소를 입력한 뒤 앱을 다시 시작합니다. [Mozilla iOS 개발 문서](https://github.com/mozilla/fxa/blob/main/docs/pairing/README.md)
- **각 앱에서** 동기화 로그인 → 이메일로 로그인(Use email instead)을 선택하세요. 서버 도메인을 확인한 뒤 FoxEscape 계정으로 로그인합니다. 일반 탭에서 홈페이지를 여는 것만으로는 앱의 로그인 절차가 시작되지 않습니다. 앱이 응답하지 않으면 서버 주소를 확인하고 앱을 완전히 종료한 뒤 다시 시도하세요.

Android Firefox 162.0.2에서 임시 HTTPS 서버로 로그인, 기기 등록, 동기화와 로그아웃을 확인했습니다. 첫 화면에서 앱 연결이 늦어지면 입력 전에 한 번 새로고침합니다. iOS는 프로토콜 자동 테스트만 통과했고 실기기에서는 확인하지 못했습니다.

모바일 로그인은 앱이 만든 PKCE 요청과 공개키를 사용합니다. 앱에서 동기화 범위별 토큰을 갱신할 수 있고, 기기를 연결 해제하면 갱신 권한도 함께 사라집니다.

## Active Directory 배포

[Windows GPO 배포 가이드](deploy/ad/README.md)와 [autoconfig.js](deploy/ad/autoconfig.js), [firefox.cfg](deploy/ad/firefox.cfg)를 제공합니다. 도메인 PC의 Firefox에 자체 서버 주소를 지정합니다. 사용자는 FoxEscape 계정으로 로그인합니다. AD 계정 인증이나 SSO는 지원하지 않습니다.

## 동기화 본문 저장소

`.env.compose`의 `SYNC_STORAGE`를 변경한 뒤 `docker compose --env-file .env.compose up -d`를 실행하세요. 계정, 토큰, 레코드 목록과 수정 시각은 계속 `DATABASE_URL`의 DB를 사용합니다.

| 값 | 새 레코드 본문과 임시 업로드 저장 위치 |
| --- | --- |
| `db` | 기본값. 계정과 같은 DB |
| `filesystem` | `SYNC_STORAGE_PATH` 아래의 `foxescape/` 폴더. Compose 기본 경로는 영구 볼륨의 `/app/data/objects` |
| `s3` | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`로 지정한 비공개 버킷의 `foxescape/` 접두사 |

S3는 HTTPS와 경로 방식 주소를 사용합니다. 예시는 [환경 변수](.env.compose.example)를 참조하세요. 전용 버킷을 먼저 만들고 해당 접두사의 객체 읽기·쓰기·삭제 권한만 부여하세요. 키는 접근을 제한한 환경 변수 파일에 보관하고 Git에 올리지 마세요. 외부 경로는 컨테이너의 쓰기 가능한 영구 볼륨에 연결해야 합니다.

기존 DB 본문은 그대로 읽고 새로 쓰는 본문부터 선택한 위치에 저장합니다. 자동 일괄 이전은 하지 않습니다. 참조가 사라진 파일은 약 1분 간격으로 최대 500개씩 삭제합니다. 외부 객체가 남아 있으면 같은 경로 또는 엔드포인트와 버킷 설정이 필요합니다. 서비스 쓰기를 중지하고 DB와 객체를 같은 시점에 백업·복원하세요. DB만 복원하면 본문을 잃을 수 있습니다.

## 백업과 업데이트

Go 버전에서도 기존 DB와 동기화 파일을 그대로 사용합니다. 서버 주소와 저장소 경로를 유지하세요. 자동화 스크립트에서 컨테이너 안의 관리 명령은 `node admin.mjs`에서 `foxescape`로 변경하세요.

- **기존 설치는 재배포 전에** 기존 DB와 볼륨을 백업하세요. 기존 볼륨의 실제 이름을 `FOXESCAPE_VOLUME`에 넣고 `FOXESCAPE_VOLUME_EXTERNAL=true`를 설정하면 Compose가 해당 볼륨을 그대로 연결합니다. 기존 `PUBLIC_URL`, `DATABASE_URL`(기존 SQLite 파일명 포함)을 유지하고 기존 도메인을 `foxescape` 서비스로 연결하세요. 이전 버전의 볼륨은 `_fxa-data`로 끝나고 DB 파일명이 `fxa.sqlite`일 수 있습니다. 기존 설치에서 초기 설정 화면이 뜨면 새 코드를 발급하지 말고 올바른 볼륨을 연결했는지 확인하세요. 쿠키 이름 변경으로 웹 로그인은 다시 필요할 수 있습니다.
- Firefox 통신에 필요한 설정·API 명칭과 기존 키 유도 문자열은 호환성을 위해 유지합니다. 기존 마이그레이션 이력은 시작 시 새 이름으로 전환합니다.
- [동기화 본문은 Firefox 브라우저에서 암호화됩니다](https://support.mozilla.org/en-US/kb/sync). 서버는 전달받은 본문을 저장합니다. 이메일, 기기명, 시각 등 메타데이터와 일부 인증 비밀값은 DB에서 읽을 수 있습니다. 앱은 DB 전체 암호화와 자동 백업을 제공하지 않습니다. 운영 환경에서 디스크와 백업을 암호화하고 복구를 시험하세요.
- 동기화 도중 발생한 삭제나 TTL 만료는 서버에도 반영됩니다. 오래된 상태를 복원해야 한다면 별도 백업을 보관하세요.

서비스를 멈추려면 `docker compose --env-file .env.compose stop`을 사용하세요. 기본 SQLite 구성에서는 중지한 상태로 데이터 볼륨 전체를 백업합니다. 외부 DB나 파일 저장소를 사용한다면 같은 시점의 백업을 확보하세요. **`down -v`는 데이터 볼륨을 삭제할 수 있습니다.**

백업을 확인한 뒤 처음 설치한 폴더에서 업데이트합니다. ZIP으로 설치했다면 첫 줄 대신 새 소스를 풀고 기존 `.env.compose`와 데이터 폴더를 유지하세요.

```sh
git pull --ff-only
docker compose --env-file .env.compose up -d --build
docker compose --env-file .env.compose ps
```

초대 코드를 쓰던 버전에서 업데이트하면 사용하지 않은 초대 코드는 삭제됩니다. 기존 계정과 동기화 데이터는 유지됩니다. 이전 버전으로 되돌리려면 업데이트 전에 만든 DB 백업이 필요합니다.

업데이트 후 `/healthz`와 기존 계정의 연결 기기·저장량을 확인하세요. 새 관리자 등록 화면이 나타나면 가입하지 말고 서비스를 중지한 뒤 이전 볼륨과 DB 주소를 확인하세요.

### DB 선택

`DATABASE_URL` 한 개가 계정과 Sync 양쪽에 적용됩니다. [GORM 데이터베이스 연결 코드](database.go)가 서버 시작 시 [SQL 마이그레이션](migrations/)을 순서대로 실행합니다. 기존 계정과 `foxescape_migrations` 이력을 그대로 사용합니다.

| DB | DATABASE_URL 예시 |
| --- | --- |
| SQLite (Docker) | `sqlite:/app/data/foxescape.sqlite` |
| PostgreSQL | `postgresql://foxescape:password@db-host:5432/foxescape` |
| MySQL | `mysql://foxescape:password@db-host:3306/foxescape` |

- SQLite는 `foxescape-data` 볼륨에 보존됩니다. 인스턴스를 하나만 운영하세요. SQLite 온라인 백업 기능을 쓰거나 서버를 정상 종료하고 볼륨을 백업하세요. 실행 중 DB 파일만 복사하면 WAL의 변경 사항이 누락될 수 있습니다.
- PostgreSQL 또는 MySQL을 선택하면 별도의 FoxEscape 전용 DB와 스키마 생성 권한이 필요합니다. DB의 내부 연결 주소를 사용하고 네트워크 연결을 확인하세요. 비밀번호의 특수문자는 URL 인코딩합니다. 원격 DB에 연결할 때는 인증서를 검증하는 TLS를 사용하세요.
- DB 변경이나 볼륨 삭제 전에 복원 가능한 백업을 만드세요. DB 주소만 바꾸면 레코드는 자동 이전되지 않습니다. 계정 UID, generation, 검증값, Sync 소유자와 레코드를 함께 보존해야 합니다.

### 외부 syncstorage-rs에서 전환할 때

기존 계정 서버의 `PUBLIC_URL`과 `DATABASE_URL`, 계정 볼륨을 유지하세요. 기존 syncstorage-rs의 테이블은 구조가 다르므로 해당 DB를 FoxEscape의 DB로 직접 지정하지 마세요. 이전 저장소의 데이터는 자동으로 복사되지 않습니다.

먼저 기존 서버에서 최신 데이터가 있는 Firefox 프로필과 서버 DB를 백업하세요. 기존 외부 저장소로 접속하던 환경에서는 예전 `SYNC_TOKEN_BASE` 값을 제거하세요. 새 저장소는 비어 있는 상태로 시작합니다. 로컬 데이터를 보존한 프로필로 다시 로그인하여 먼저 업로드하고 별도 프로필에서 확인한 후 나머지 기기를 전환하세요. 검증이 끝날 때까지 예전 저장소를 유지하세요.

## 문제 해결

| 증상 | 확인할 항목 |
| --- | --- |
| 도메인에 접속할 수 없음 | DNS와 TCP 80·443 포트, 프록시와 인증서 발급 상태를 확인하세요. |
| 서버 시작 중 DB 오류 | `DATABASE_URL`, DB 권한, 볼륨 연결과 외부 파일 위치를 확인하세요. |
| Firefox가 다른 로그인 페이지를 엶 | 브라우저 설정과 `PUBLIC_URL`이 일치하는지 확인하고 재시작하세요. 기본 구성에서 `/.well-known/fxa-client-configuration`의 `sync_tokenserver_base_url`도 같은 주소여야 합니다. |
| 모바일에서 앱 응답이 없음 | HTTPS 주소를 확인하고 화면을 한 번 새로고침하세요. 계속 실패하면 앱을 완전히 종료한 뒤 설정에서 이메일 로그인을 다시 시작하세요. |

최근 로그는 다음 명령으로 확인합니다. 다른 사람에게 공유하기 전에 이메일, 토큰, 로그인 주소의 쿼리 문자열과 요청 본문을 가리세요.

```sh
docker compose --env-file .env.compose logs --tail=80
```

## 구현 범위

- [계정 API](http.go)와 [로그인 페이지](web/client.ts)는 Firefox Desktop WebChannel, OAuth 코드 교환, PKCE S256, Bearer와 Hawk 세션 인증, 프로필 및 기기 등록을 지원합니다. 로그인 페이지와 `/api/signup`, `/api/login`은 자체 규격입니다.
- [브라우저 키 처리](web/keys.ts)는 PBKDF2와 HKDF로 인증값과 동기화 키를 분리합니다. Firefox가 로그인 과정에서 전달한 공개키를 사용해 키를 JWE로 암호화합니다. 서버는 scrypt 검증값을 저장합니다. 로그인 페이지를 제공하는 서버의 무결성을 신뢰하는 구조입니다.
- [내장 Sync 구현](sync.go)은 `/1.0/sync/1.5`에서 OAuth 범위와 키 ID를 확인해 저장소용 Hawk 자격을 발급합니다. `/1.5/{uid}`는 컬렉션, 레코드 읽기·쓰기·삭제, 수정 시각 조건, 페이지 조회, TTL, 일괄 업로드와 커밋을 처리합니다. 저장소는 Firefox의 레코드 내용을 해독하지 않습니다. 컬렉션 이름, 레코드 ID, 수정 시각 등의 메타데이터는 서버에 보입니다. [Sync 1.5 규격](https://mozilla-services.readthedocs.io/en/latest/storage/apis-1.5.html)
- 세션과 모바일 갱신 토큰은 최대 90일, 인증 코드는 2분, OAuth 및 저장소 접근 자격은 최대 1시간 유효합니다. 사용자별 저장 용량 제한은 없습니다. DB와 백업에는 인증 비밀 값이 들어가므로 접근을 제한하세요. 요청 본문과 인증 헤더는 프록시 로그에 남기지 마세요.
- Firefox Desktop 162.0.2의 북마크 전송을 검증했습니다. 전체 Mozilla 계정 서비스 및 모든 Sync 클라이언트와의 호환성은 보장하지 않습니다. QR 페어링, 푸시, 탭 보내기, 2단계 인증과 비밀번호 변경·복구는 지원하지 않습니다. 실제 민감 정보를 저장하기 전 보안 검토를 권장합니다.
