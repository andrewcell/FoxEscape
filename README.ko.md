<img src="assets/logos/03-open-globe.svg" alt="" width="80">

# FoxEscape

**한국어** · [English](README.md) · [상세 운영 가이드](EXTRA.md) · [Linux systemd 등록](EXTRA.md#systemd)

Firefox에서 북마크, 방문 기록, 열린 탭을 내 서버로 동기화하세요. FoxEscape는 계정 관리와 Sync 저장소를 하나의 Go 서버에서 제공합니다.

**공개 베타** · 데스크톱 Firefox를 중심으로 테스트했습니다. 모바일은 실험 단계입니다. [보안 안내](SECURITY.md#한국어)를 확인하고 중요한 데이터는 별도로 백업하세요.

기존 설치를 업데이트한다면 먼저 [백업과 업데이트](EXTRA.md#백업과-업데이트)를 읽으세요.

## Docker Compose 설치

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

5. 본인 도메인의 `/healthz`에서 `{"ok":true}`를 확인하세요. **신규 설치에서만** 아래 명령으로 코드를 발급하고 15분 안에 `/admin`에서 첫 관리자를 등록하세요. 등록 전까지 접근을 제한하세요. 이후 가입은 초대 코드가 필요합니다.

```sh
docker compose --env-file .env.compose exec foxescape foxescape setup
```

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
