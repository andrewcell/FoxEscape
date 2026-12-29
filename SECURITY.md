# Security

[한국어](#한국어)

FoxEscape is a public beta. It has not undergone an independent security audit. Test with a separate Firefox profile and maintain offline backups before relying on it for important data.

## Report a vulnerability

Use **Security → Report a vulnerability** on the GitHub repository when [private reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately) is available. If the option is missing, open a public issue asking for a private contact method without disclosing the vulnerability.

Include the commit, platform, deployment method, affected component, impact and steps using disposable data. Remove account details, URLs containing identifiers, credentials, configuration files, setup codes, cookies, private keys and Sync payloads. Avoid posting sensitive details in public issues or pull requests.

## Deployment considerations

- Use a permanent HTTPS origin. Browser key derivation depends on this origin, the normalized email and the password. Lost passwords cannot be reset to recover existing encrypted records.
- Keep the setup code private. It expires in 15 minutes, and issuing a replacement cancels the previous code. An existing instance unexpectedly asking for setup may be connected to the wrong database.
- The server supplies the browser code that handles keys. Protect the server, reverse proxy and update channel. Restrict access to the database, object store, logs and backups. Firefox encrypts Sync record contents, while account details, metadata and some credentials remain accessible to the server.
- Consult the [operations guide](EXTRA.en.md) for backup, device revocation and client limitations. Mobile support is experimental.

## 한국어

FoxEscape는 공개 베타이며 독립적인 보안 감사를 받지 않았습니다. 중요한 데이터를 연결하기 전에 별도 Firefox 프로필에서 시험하고 오프라인 백업을 보관하세요.

### 취약점 신고

GitHub 저장소의 **Security → Report a vulnerability**에서 비공개로 신고하세요. 메뉴가 보이지 않으면 취약점 세부 정보 없이 비공개 연락 방법만 공개 이슈로 문의하세요.

커밋, 운영 환경, 배포 방법, 영향과 임시 데이터로 재현하는 절차를 알려주세요. 계정 정보, 식별자가 포함된 URL, 인증 정보, 설정 파일, 설정 코드, 쿠키, 비밀 키, 동기화 데이터는 제외하세요.

### 운영 시 주의사항

- 브라우저는 HTTPS 주소, 이메일과 비밀번호를 사용해 키를 만듭니다. 서버 주소를 유지하고 비밀번호를 안전하게 보관하세요. 비밀번호를 잊으면 암호화된 기존 기록을 복구할 수 없습니다.
- 초기 설정 코드는 15분간 유효하며 재발급하면 이전 코드가 만료됩니다. 기존 설치에서 초기 설정 화면이 뜨면 먼저 DB와 볼륨 연결을 확인하세요.
- 키를 처리하는 웹 코드를 서버가 제공합니다. 서버와 프록시, 업데이트 경로를 보호하세요. Firefox는 동기화 본문을 암호화하지만 계정 정보, 메타데이터와 일부 인증 정보는 서버에서 접근할 수 있습니다. DB, 외부 저장소, 로그와 백업에 대한 접근을 제한하세요.
- 백업, 기기 해제와 클라이언트 제한은 [상세 운영 가이드](EXTRA.md)를 참고하세요. 모바일 지원은 실험 단계입니다.
