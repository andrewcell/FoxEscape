<img src="assets/logos/03-open-globe.svg" alt="" width="80">

# FoxEscape

**한국어** · [English](README.md) · [상세 운영 가이드](EXTRA.md)

FoxEscape는 계정과 기기 관리 기능을 갖춘 Go 기반의 경량 셀프 호스팅 Firefox Sync 서버입니다.

내 서버를 통해 여러 기기에서 북마크, 방문 기록, 열린 탭을 동기화하세요.

**공개 베타** · 데스크톱 Firefox를 중심으로 테스트했습니다. 모바일은 실험 단계입니다. [보안 안내](SECURITY.md#한국어)를 확인하고 중요한 데이터는 별도로 백업하세요.

기존 설치를 업데이트한다면 먼저 [백업과 업데이트](EXTRA.md#백업과-업데이트)를 읽으세요.

설치 방법 선택 · [내려받아 바로 실행](#단독-실행) · [Docker Compose](#docker-compose) · [소스에서 빌드](#소스에서-빌드) · [Linux systemd](EXTRA.md#systemd)

## Docker Compose

1. [Docker Compose](https://docs.docker.com/compose/install/)가 설치된 서버에 도메인을 연결하고 TCP 80·443 포트를 준비합니다.
2. GitHub의 **Code → Download ZIP**으로 내려받아 압축을 풀고 `docker-compose.yml`이 있는 폴더에서 아래 명령을 실행합니다.

```sh
cp .env.compose.example .env.compose
chmod 600 .env.compose
nano .env.compose
```

3. `PUBLIC_URL=https://accounts.example.com`을 본인 도메인으로 바꿉니다. 기존 HTTPS 프록시를 쓴다면 `COMPOSE_PROFILES=https` 줄을 지우고 같은 Docker 네트워크의 `http://foxescape:3030`으로 연결하세요.
4. 저장 후 실행합니다.

```sh
docker compose --env-file .env.compose up -d --build
docker compose --env-file .env.compose ps
```

5. 본인 도메인의 `/healthz`에서 `{"ok":true}`를 확인하세요. **신규 설치에서만** 아래 명령으로 코드를 발급하고 15분 안에 `/admin`에서 첫 관리자를 등록하세요. 등록 전까지 접근을 제한하세요. 이후에는 관리자가 계정을 추가하거나 가입 신청을 승인합니다.

```sh
docker compose --env-file .env.compose exec foxescape foxescape setup
```

## 단독 실행

### 내려받아 바로 실행

[GitHub Releases](https://github.com/andrewcell/FoxEscape/releases)에서 운영체제와 CPU에 맞는 **실행 파일 하나**를 받으세요. 웹 화면과 SQLite가 내장되어 있어 Docker, Go, Node.js를 설치할 필요가 없습니다.

| 운영체제 | [v0.1.0-beta.1](https://github.com/andrewcell/FoxEscape/releases/tag/v0.1.0-beta.1) |
| --- | --- |
| Windows | [x64](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/foxescape-windows-x64.exe) · [ARM64](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/foxescape-windows-arm64.exe) |
| macOS | [Apple Silicon·Intel 공용](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/foxescape-macos-universal) |
| Linux | [x64](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/foxescape-linux-x64) · [ARM64](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/foxescape-linux-arm64) |

받은 파일의 해시를 [SHA256SUMS](https://github.com/andrewcell/FoxEscape/releases/download/v0.1.0-beta.1/SHA256SUMS)와 대조하세요. Windows 파일은 코드 서명이 없고 macOS 파일은 Apple 공증을 받지 않았습니다. 쓰기 가능한 폴더에 Windows는 `foxescape.exe`, macOS와 Linux는 `foxescape`라는 이름으로 저장한 뒤 그 폴더에서 터미널을 여세요.

**외부에 공개할 서버라면** 첫 계정 등록 전에 [HTTPS 프록시와 `PUBLIC_URL`을 설정](EXTRA.md#2-실행-환경-설정)하세요. 등록 후에는 이 주소를 유지해야 합니다. 내 컴퓨터에서 시험할 때는 기본 설정으로 아래 명령을 실행하면 됩니다.

**Windows PowerShell**

```powershell
.\foxescape.exe setup  # 최초 설치 시에만 실행
.\foxescape.exe serve
```

**macOS와 Linux**

```sh
chmod +x ./foxescape
./foxescape setup  # 최초 설치 시에만 실행
./foxescape serve
```

터미널을 열어 두고 15분 안에 발급된 코드로 첫 관리자를 등록하세요. 로컬에서는 [http://127.0.0.1:3030/admin](http://127.0.0.1:3030/admin)을, 공개 서버에서는 본인 도메인의 `/admin`을 여세요. 등록 전까지 외부 접근을 제한하세요.

기본 DB는 실행한 폴더의 `data/foxescape.sqlite`에 저장됩니다. 재시작할 때는 같은 폴더와 환경 설정에서 `serve` 명령만 실행하세요. 업데이트할 때는 데이터를 백업하고 실행 파일만 교체하세요.

### 소스에서 빌드

Linux 서버에 Go 1.27.5 이상, C 컴파일러, Node.js 24.14 이상과 npm을 설치하세요. 같은 서버의 HTTPS 리버스 프록시를 `http://127.0.0.1:3030`으로 연결하세요. `go.mod`가 있는 폴더에서 예시 도메인을 본인 주소로 바꿔 실행합니다.

```sh
npm ci --ignore-scripts --include=dev
CGO_ENABLED=1 npm run build
export PUBLIC_URL=https://accounts.example.com
export DATABASE_URL="sqlite:$HOME/foxescape-server/data/foxescape.sqlite"
./dist/foxescape setup  # 최초 설치 시에만 실행
./dist/foxescape serve
```

터미널을 열어 두고 15분 안에 `/admin`에서 발급된 코드로 첫 관리자를 등록하세요. 재시작할 때는 `export` 두 줄을 다시 적용하고 `serve`만 실행하세요. [Linux·Windows 상세 가이드](EXTRA.md#단독-실행)

## Firefox 연결

- **PC** — `about:config`에서 `identity.fxaccounts.autoconfig.uri`를 `PUBLIC_URL`과 같은 문자열로 설정하고 재시작한 뒤 **설정 → 동기화**에서 로그인합니다.
- **Android** — 설정 → Firefox 정보에서 로고를 5번 누릅니다. Sync Debug → Custom Mozilla account server에 `PUBLIC_URL`을 입력하고 Stop Firefox로 종료합니다. 다시 열어 **이메일로 로그인**하세요.
- **iOS** — 설정에서 앱 버전을 5번 누르고 Advanced Account Settings에서 사용자 지정 계정 서버를 설정하세요. 실기기 검증 전입니다.

`/settings`에서 기기 관리와 저장 용량을 확인할 수 있습니다. 기기 추가 QR은 설정 안내 링크입니다.

## 저장과 복구

Compose의 기본 데이터는 `foxescape-data` 볼륨에 저장됩니다. PostgreSQL·MySQL이나 폴더·S3 저장소는 [환경 변수 예시](.env.compose.example)를 참고하세요.

- 업데이트 전 DB와 외부 파일을 함께 백업하고 기존 볼륨과 `DATABASE_URL`을 유지하세요. 이전 볼륨을 연결할 때는 `FOXESCAPE_VOLUME`에 실제 이름을 넣고 `FOXESCAPE_VOLUME_EXTERNAL=true`로 설정하세요.
- 모든 기기를 잃어도 서버 데이터가 남아 있으면 원래 서버 주소, 이메일, 비밀번호로 다시 로그인해 복구할 수 있습니다. **비밀번호를 잊으면 암호화된 기록을 복구할 수 없습니다.**

[Windows 그룹 정책 배포](deploy/ad/README.md) · [Compose 설정](docker-compose.yml)

FoxEscape는 Mozilla와 제휴하지 않은 독립 프로젝트입니다. 프로젝트 라이선스는 아직 정하지 않았습니다. [외부 라이브러리 고지](THIRD_PARTY_NOTICES.md)
