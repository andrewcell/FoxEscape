# Active Directory에서 Firefox 동기화 서버 지정

Windows 도메인에 가입한 PC의 Firefox Desktop 설치 폴더로 두 파일을 배포합니다. 사용자는 FoxEscape 이메일과 비밀번호로 로그인합니다. AD 계정이나 비밀번호는 서버에 전송하지 않습니다. LDAP 인증 및 Windows 통합 로그인은 제공하지 않습니다.

[Mozilla의 Preferences 정책](https://mozilla.github.io/policy-templates/#preferences) 허용 목록에 `identity.fxaccounts.autoconfig.uri`가 없으므로 [Firefox AutoConfig](https://support.mozilla.org/en-US/kb/customizing-firefox-using-autoconfig)를 사용합니다.

## 배포 준비

1. 서버의 첫 관리자를 먼저 등록하고 HTTPS 연결과 `/.well-known/fxa-client-configuration` 응답을 확인하세요. 각 PC가 같은 주소와 인증서를 신뢰해야 합니다.
2. [firefox.cfg](firefox.cfg)의 예시 주소를 실제 `PUBLIC_URL`로 바꾸세요. 예를 들어 `https://accounts.example.com`처럼 경로와 끝 슬래시를 제외합니다. 첫 줄의 주석을 유지하세요. [autoconfig.js](autoconfig.js)는 그대로 사용하세요. 두 파일은 UTF-8 BOM 없이 LF 줄바꿈으로 저장합니다.
3. 두 파일을 예를 들어 `\\contoso.com\NETLOGON\FoxEscape\`에 복사하세요. 대상 컴퓨터 계정에는 읽기만 허용하고 쓰기는 신뢰하는 배포 관리자에게 한정하세요. 파일에는 개인 정보나 비밀번호를 넣지 마세요.
4. 기존 Firefox AutoConfig가 있으면 기존 설정을 백업하고 해당 cfg에 FoxEscape 설정을 병합하세요. 예제는 기본 내장 Sync 서버를 사용하며 Firefox 시작 시 계정과 동기화 주소를 함께 지정합니다. 기존 로그인 프로필은 동기화 데이터를 백업한 뒤 기존 계정에서 로그아웃하고 별도 시험 프로필에서 먼저 검증하세요.

## 그룹 정책 관리

`gpmc.msc`에서 시험용 **컴퓨터** OU에 새 GPO를 연결하고 **컴퓨터 구성 → 기본 설정 → Windows 설정 → 파일**에서 두 개의 파일 항목을 만드세요. 다음 예시는 기본 64비트 설치 경로를 사용합니다.

| 순서 | 원본 파일 | 대상 파일 |
| --- | --- | --- |
| 1 | `\\contoso.com\NETLOGON\FoxEscape\firefox.cfg` | `C:\Program Files\Mozilla Firefox\firefox.cfg` |
| 2 | `\\contoso.com\NETLOGON\FoxEscape\autoconfig.js` | `C:\Program Files\Mozilla Firefox\defaults\pref\autoconfig.js` |

- 최초 시험에서는 **만들기(Create)** 를 사용하세요. 이 GPO가 관리하는 파일의 내용까지 갱신하려면 경로와 백업을 확인하고 **바꾸기(Replace)** 를 사용하세요. 기존 조직 설정이 있는 PC에 예제 파일을 덮어쓰지 마세요.
- 항목 수준 대상 지정에서 해당 설치 경로에 `firefox.exe`가 있는 PC로 한정하세요. 32비트 설치는 실제 경로에 맞게 별도 지정하세요.
- Firefox의 [DisableFirefoxAccounts](https://mozilla.github.io/policy-templates/#disablefirefoxaccounts) 정책이 켜져 있으면 해제하세요. 파일 배포에는 Firefox ADMX가 필요하지 않습니다.

## 확인과 복구

1. 시험 PC의 관리자 명령 프롬프트에서 `gpupdate /target:computer /force`를 실행합니다. `gpresult /scope computer /r`로 GPO와 파일 복사를 확인합니다.
2. Firefox를 완전히 종료하고 다시 엽니다. `about:config`에서 `identity.fxaccounts.autoconfig.uri`의 주소와 잠금을 확인합니다. `about:policies`는 다른 정책과의 충돌 확인에 사용하세요. 파일 기반 AutoConfig 설정은 여기에서 확인하기 어렵습니다.
3. 설정 → 동기화에서 로그인 페이지가 자체 서버의 주소인지 확인하고 시험 계정으로 연결하세요. `/settings/clients`에서 등록된 기기를 확인한 뒤 적용 범위를 확대하세요.
4. 복구하려면 먼저 시험 계정에서 로그아웃하세요. GPO의 파일 배포를 중지하고 이 정책으로 추가한 `autoconfig.js`와 `firefox.cfg`만 제거하거나 백업을 복원하세요. GPO 연결을 끊어도 복사된 파일이 남을 수 있습니다. Firefox 재시작 후 `pref()`로 지정한 주소가 프로필에 남아 있으면 기존 설정으로 복원하세요.
