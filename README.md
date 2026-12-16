# PC 견적 커뮤니티

웹서비스설계 Term Project (개인). 사용자가 PC 견적(부품 6종)을 짜면 서버가 호환 규칙 C1~C8을 검사하고, 통과한 견적을 공개하면 인증 리뷰어 N명(기본 2)이 승인할 때 "인증 견적"으로 바뀝니다. 인증 후 부품이 바뀌면 DRAFT로 돌아가고 기존 리뷰는 무효가 됩니다. 요구사항과 설계 결정은 [`docs/SPEC.md`](docs/SPEC.md)에 있습니다.

## 서비스 소개

- 방문자: 공개·인증 견적 열람, 호환 검사
- USER: 견적 작성·부품 변경·공개·삭제(DRAFT)
- REVIEWER: 남의 공개 견적에 승인/이의
- ADMIN: 부품 관리, 리뷰어 지정·해제, 견적 숨김, 이력 조회

견적 상태: `DRAFT → PUBLISHED → VERIFIED`, 관리자가 숨기면 `HIDDEN`(종료).

## 사용 기술

Node.js 24 · Express 5 · MySQL 8.4(`mysql2/promise`) · JWT(HS256)+bcryptjs · React 19 + Vite + react-router-dom · `node:test` · Docker Compose. ORM·검증 라이브러리·상태관리 라이브러리는 쓰지 않았습니다.

## 설치·실행

### 로컬 개발

```bash
cp .env.example .env            # 값을 채운다 (DB_HOST=127.0.0.1, DB_PORT=3307 등)
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d db   # MySQL (127.0.0.1:3307)
npm install && npm --prefix client install
npm run dev                     # 서버 :3000 (처음 시작할 때 스키마 생성·시드)
npm run client:dev              # 화면 :5173 (/api는 :3000으로 프록시)
```

### Docker (배포 형태)

```bash
cp .env.example .env            # JWT_SECRET, SEED_PASSWORD, DB_*, MYSQL_ROOT_PASSWORD 필수
docker compose up -d --build    # db + app. http://<서버 주소>:${HOST_PORT:-8080}
```

`db`는 외부 포트를 열지 않습니다. `app`이 시작할 때 DB 연결을 최대 30초 재시도한 뒤 스키마 생성 → 비어 있으면 시드를 넣습니다.

## 환경변수

| 이름 | 설명 |
|---|---|
| `SEED_PASSWORD` | 시드 계정 공통 비밀번호. `NODE_ENV=production`에서 비어 있으면 서버가 시작하지 않음 (개발 기본값은 `src/db.js` 참고) |
| `JWT_SECRET` | JWT 서명 키, 32자 이상 |
| `DB_HOST` `DB_PORT` `DB_USER` `DB_PASSWORD` `DB_NAME` | DB 접속 정보. compose의 `app`은 `DB_HOST=db`, `DB_PORT=3306`으로 덮어씀 |
| `MYSQL_ROOT_PASSWORD` | compose의 MySQL root 비밀번호 (테스트의 트리거 생성에도 사용) |
| `HOST_PORT` | 외부에 여는 포트 (기본 8080) |
| `REQUIRED_APPROVALS` | 인증에 필요한 승인 수 (기본 2) |
| `POWER_OTHER_W` `POWER_MARGIN_PCT` | C7 파워 계산의 기타 부품 전력(기본 100)과 여유율 % (기본 130) |
| `TEST_DATABASE_URL` | 통합 테스트용 DB, 예: `mysql://root:<비밀번호>@127.0.0.1:3307/pcbuild_test` |

## DB 초기화와 예시 데이터

```bash
npm run db:reset -- --yes       # 테이블 삭제 → 스키마 → 시드
```

시드는 `users`가 비어 있을 때만 들어갑니다. 계정 6개(`admin`, `reviewer1~3`, `user1~2`, 비밀번호는 `SEED_PASSWORD`), 가상 부품 38건(판매 중지 1건 포함), 시연용 견적 3개(인증 견적, 승인 1건의 공개 견적, C2·C3가 실패하는 DRAFT)가 들어갑니다.

## 테스트

```bash
npm run test:unit    # 호환 규칙 단위 테스트 (DB 불필요)
npm test             # 단위 + 통합 (TEST_DATABASE_URL 필요, 각 테스트 시작 시 테이블 TRUNCATE + 시드)
```

통합 테스트는 실제 MySQL에 대해 인증·부품·견적 CRUD, 공개→검토→인증→수정→숨김, 트랜잭션 롤백(트리거로 실패 주입), 동시성(`Promise.all`)을 검증합니다. 실행 로그는 `docs/evidence/`에 있습니다.

## 주요 API

오류 본문은 `{ code, message, details? }`. 검사 순서는 401 → 400 → 404 → 403 → 409 → 422.

| 메서드 | 경로 | 권한 | 설명 |
|---|---|---|---|
| GET | `/api/health` | 공개 | 서버·DB 상태 |
| POST | `/api/auth/signup` · `/api/auth/login` | 공개 | 가입(역할은 항상 USER) · 로그인 |
| GET | `/api/me` | 로그인 | 내 정보 |
| GET | `/api/parts` | 공개 | 부품 목록 (`all=1`은 ADMIN만 비활성 포함) |
| POST · PATCH | `/api/parts` · `/api/parts/:id` | ADMIN | 부품 등록·수정·비활성화 |
| POST | `/api/compat/check` | 공개 | 저장 없는 호환 검사 (규칙 8개 결과) |
| GET | `/api/builds` | 공개 | 공개·인증 견적 목록 (status·search·page) |
| GET | `/api/builds/mine` | 로그인 | 내 견적 |
| POST | `/api/builds` | 로그인 | 견적 작성 |
| GET · DELETE | `/api/builds/:id` | 공개* · 작성자 | 상세 (*DRAFT·HIDDEN은 작성자·ADMIN) · DRAFT 삭제 |
| PUT | `/api/builds/:id/parts` | 작성자 | 부품 전체 교체 |
| POST | `/api/builds/:id/publish` | 작성자 | 공개 (호환 실패 시 422 + 규칙 8개) |
| POST | `/api/builds/:id/reviews` | REVIEWER | 승인/이의 (`buildVersion` 포함) |
| POST | `/api/builds/:id/hide` | ADMIN | 숨김 (사유 5~200자) |
| GET | `/api/builds/:id/history` | 작성자·ADMIN | 변경 이력 |
| GET · PATCH | `/api/users` · `/api/users/:id/role` | ADMIN | 회원 목록 · USER↔REVIEWER 변경 |

## 폴더 구조

```
src/            server.js(진입점) · app.js(라우트·에러 처리) · build-service.js(업무 규칙)
                repository.js(SQL) · compat.js(호환 규칙 순수 함수) · auth.js · validate.js
                db.js(풀·스키마·시드·withTx) · schema.sql · seed-parts.js · config.js · errors.js
scripts/        reset-db.js
client/         React 화면 (빌드 결과 client/dist를 Express가 같은 포트에서 서빙)
tests/          compat.test.js(단위) · api.test.js · flow.test.js · helpers.js
docs/           SPEC.md · AI_USAGE.md · evidence/(테스트 로그)
Dockerfile · docker-compose.yml · docker-compose.dev.yml · .env.example
```
