# PC 견적 커뮤니티 — 구현 명세 (Claude Code용)

> 원본 설계: 「PC 견적 커뮤니티 — 설계 산출물」(요구분석서 + 설계 산출물 탭). 이 파일은 그 설계를 **구현 가능한 단위로 확정**한 것이다. 설계서와 이 파일이 다르면 **이 파일이 우선**이다 (차이는 §12에 모아 둠).
> 마감: **2026-12-18 23:59 KST**. 기능 추가보다 §11 단계 순서대로 "돌아가는 핵심 흐름 + 테스트 + 배포"를 먼저 끝낸다.

## 0. 시작점

- 저장소에 이전 SQLite 베이스(`src/compat.js`, `src/seed-parts.js`, `client/`, `tests/compat.test.js` 등)가 **있으면**: 구조·화면·호환 함수·시드·테스트 시나리오는 그대로 살리고 **DB 계층만 MySQL로 교체**한다. `node:sqlite`, `DatabaseSync`, 동기 `tx()`는 전부 제거.
- **없으면**: 아래 명세대로 새로 만든다.
- 어느 쪽이든 최종 구조는 §2와 같아야 한다.

## 1. 한 문장 요약

사용자가 PC 견적(부품 6종)을 짜면 서버가 호환 규칙 C1~C8을 검사하고, 통과한 견적을 공개하면 인증 리뷰어 N명(기본 2)이 승인(이의 0)할 때 시스템이 "인증 견적(VERIFIED)"으로 바꾼다. 인증 후 부품이 바뀌면 DRAFT로 되돌리고 기존 리뷰를 무효화한다.

## 2. 기술 스택과 구조 (확정)

| 층 | 선택 |
|---|---|
| 런타임 | Node.js 24, ES modules (`"type": "module"`) |
| 서버 | Express 5 |
| DB | **MySQL 8.4**, 드라이버 `mysql2/promise` (커넥션 풀) |
| 인증 | `jsonwebtoken`(HS256, 2h) + `bcryptjs`(cost 10) — 네이티브 빌드 없는 bcryptjs 사용 |
| 화면 | React 19 + Vite + react-router-dom, 빌드 결과(`client/dist`)를 Express가 같은 포트에서 서빙 |
| 테스트 | `node:test` + `node:assert/strict`. 단위 테스트는 DB 없이, 통합 테스트는 실제 MySQL 테스트 DB |
| 배포 | Docker Compose: `db`(mysql:8.4) + `app`(Node, 멀티 스테이지 빌드) |

ORM·쿼리빌더·검증 라이브러리·상태관리 라이브러리는 **쓰지 않는다** (코드 설명 시연 때문에 SQL과 검사 로직이 눈에 보여야 함).

```
src/
  server.js           진입점: 환경변수 검증, 풀 생성, 스키마 보장, 시드, listen
  app.js              createApp({ pool, secret, config }) — 라우트 + 입력 형식 검사(400) + 공통 에러 핸들러
  config.js           업무 숫자: REQUIRED_APPROVALS, POWER_OTHER_W, POWER_MARGIN_PCT, PAGE_SIZE
  errors.js           AppError(status, code, message, details) + 헬퍼
  validate.js         요청 모양 검사 (400만 던짐)
  auth.js             signup/login, required/optional 미들웨어, requireRole
  compat.js           호환 규칙 순수 함수 (DB·Express import 금지)
  db.js               createPool, ensureSchema, seed, withTx
  schema.sql          DDL (§4)
  seed-parts.js       가상 부품 데이터 38건
  repository.js       SQL만. 모든 함수 첫 인자는 conn (pool 또는 트랜잭션 커넥션)
  build-service.js    업무 규칙: 누가/어떤 상태에서/어떤 조건으로 (§6, §7)
scripts/reset-db.js   DROP → 스키마 → 시드 (--yes로 질문 생략)
client/               React
tests/
  compat.test.js      단위
  helpers.js          테스트 DB 초기화 + 임의 포트 서버 + 역할별 요청 헬퍼
  api.test.js         인증·부품·견적 CRUD
  flow.test.js        공개→검토→인증→수정→숨김, 트랜잭션·동시성
docs/
  SPEC.md (이 파일), AI_USAGE.md, evidence/ (테스트 로그)
```

## 3. 역할과 권한

권한은 **매 요청마다 DB의 `users.role`** 로 판정한다 (토큰의 클레임 아님 → 리뷰어 해제가 즉시 반영).

| 역할 | 가능 |
|---|---|
| 방문자 (비로그인) | 공개·인증 견적 목록/상세, 부품 목록, 호환 검사(저장 없음) |
| USER | + 견적 작성·부품 변경·삭제·공개, 내 견적, 내 견적 이력 |
| REVIEWER | + 남의 PUBLISHED 견적 검토 |
| ADMIN | + 부품 등록·수정·비활성화, 리뷰어 지정·해제, 견적 숨김, 모든 견적·이력 조회 |

## 4. 데이터 모델 (MySQL DDL)

`src/schema.sql`에 그대로 둔다. 모든 테이블 `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`. 시각은 UTC `DATETIME(3)`.

```sql
CREATE TABLE IF NOT EXISTS users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(20)  NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  role          ENUM('USER','REVIEWER','ADMIN') NOT NULL DEFAULT 'USER',
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
);

CREATE TABLE IF NOT EXISTS parts (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  category     ENUM('CPU','MB','RAM','GPU','PSU','CASE') NOT NULL,
  name         VARCHAR(80)  NOT NULL,
  brand        VARCHAR(40)  NOT NULL,
  price        INT UNSIGNED NOT NULL,
  active       TINYINT(1)   NOT NULL DEFAULT 1,
  socket       VARCHAR(20)  NULL,          -- CPU, MB
  memory_type  ENUM('DDR4','DDR5') NULL,   -- MB, RAM
  memory_slots TINYINT UNSIGNED NULL,      -- MB
  form_factor  ENUM('ITX','mATX','ATX') NULL, -- MB: 보드 크기 / CASE: 최대 지원 크기
  length_mm    SMALLINT UNSIGNED NULL,     -- GPU: 카드 길이 / CASE: 허용 길이
  power_w      SMALLINT UNSIGNED NULL,     -- CPU·GPU: 소비전력 / PSU: 정격
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_parts_cat (category, active)
);

CREATE TABLE IF NOT EXISTS builds (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  user_id       INT NOT NULL,
  title         VARCHAR(60) NOT NULL,
  status        ENUM('DRAFT','PUBLISHED','VERIFIED','HIDDEN') NOT NULL DEFAULT 'DRAFT',
  version       INT UNSIGNED NOT NULL DEFAULT 1,
  hidden_reason VARCHAR(200) NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_builds_status (status, updated_at)
);

CREATE TABLE IF NOT EXISTS build_parts (
  build_id INT NOT NULL,
  category ENUM('CPU','MB','RAM','GPU','PSU','CASE') NOT NULL,
  part_id  INT NOT NULL,
  quantity TINYINT UNSIGNED NOT NULL DEFAULT 1,
  PRIMARY KEY (build_id, category),                 -- BR-02 종류당 1개
  FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE,
  FOREIGN KEY (part_id)  REFERENCES parts(id),
  CHECK (quantity BETWEEN 1 AND 8)
);

CREATE TABLE IF NOT EXISTS reviews (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  build_id      INT NOT NULL,
  reviewer_id   INT NOT NULL,
  build_version INT UNSIGNED NOT NULL,
  verdict       ENUM('APPROVE','OBJECT') NOT NULL,
  comment       VARCHAR(300) NOT NULL DEFAULT '',
  valid         TINYINT(1) NOT NULL DEFAULT 1,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_review (build_id, reviewer_id, build_version),  -- BR-07
  FOREIGN KEY (build_id)    REFERENCES builds(id),
  FOREIGN KEY (reviewer_id) REFERENCES users(id),
  INDEX idx_reviews_tally (build_id, build_version, valid)
);

CREATE TABLE IF NOT EXISTS build_history (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  build_id    INT NOT NULL,
  actor_id    INT NOT NULL,
  action      ENUM('CREATE','UPDATE_PARTS','PUBLISH','REVIEW','VERIFY','REVERT_TO_DRAFT','HIDE') NOT NULL,
  from_status ENUM('DRAFT','PUBLISHED','VERIFIED','HIDDEN') NULL,
  to_status   ENUM('DRAFT','PUBLISHED','VERIFIED','HIDDEN') NOT NULL,
  version     INT UNSIGNED NOT NULL,
  note        VARCHAR(300) NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (build_id) REFERENCES builds(id) ON DELETE CASCADE,
  FOREIGN KEY (actor_id) REFERENCES users(id),
  INDEX idx_history_build (build_id, id)
);
```

- 부품은 삭제하지 않는다 (BR-13). 부품 DELETE API 없음.
- `build_history`는 INSERT만 (BR-15). UPDATE/DELETE 하는 코드 금지 (DRAFT 삭제 시 CASCADE만 예외).
- 풀 설정: `{ charset: 'utf8mb4', timezone: 'Z', dateStrings: true, connectionLimit: 10, namedPlaceholders: false }`.

## 5. 호환 규칙 (`src/compat.js`, 순수 함수)

```js
checkCompatibility(items, cfg) → { ok: boolean, results: Array<{ rule, title, ok: true|false|null, message }> }
// items = { CPU?: { part, quantity }, MB?: {...}, RAM?: {...}, GPU?: {...}, PSU?: {...}, CASE?: {...} }
// part = parts 행 (active는 boolean)
```

- 결과는 **항상 8개**, C1→C8 순서. 첫 실패에서 멈추지 않는다 (BR-17).
- `ok: null` = **판정 불가** (그 규칙에 필요한 부품이 아직 없음). 전체 `ok`는 8개가 **전부 true**일 때만 true → 판정 불가도 공개를 막는다.
- 경계값은 **같으면 통과** (C4·C5·C6·C7).

| ID | 필요한 부품 | 통과 조건 | message 예 |
|---|---|---|---|
| C1 | — | 6종 모두 존재 | `빠진 부품: 케이스` |
| C2 | CPU, MB | `cpu.socket === mb.socket` | `CPU는 AM5, 메인보드는 LGA1700` |
| C3 | RAM, MB | `ram.memory_type === mb.memory_type` | `메모리는 DDR4, 메인보드는 DDR5` |
| C4 | RAM, MB | `ram.quantity <= mb.memory_slots` | `메모리 4장 / 슬롯 2개` |
| C5 | MB, CASE | `rank(mb.form_factor) <= rank(case.form_factor)`, ITX=1 < mATX=2 < ATX=3 | `보드 ATX / 케이스 최대 mATX` |
| C6 | GPU, CASE | `gpu.length_mm <= case.length_mm` | `그래픽카드 340mm / 케이스 허용 320mm` |
| C7 | CPU, GPU, PSU | `requiredPower <= psu.power_w` | `필요 520W = (100 + 200 + 100) × 1.3 / 파워 500W` |
| C8 | — | 담긴 부품 중 `active === false` 없음 | `판매 중지: GTX 1660 SUPER` |

C7은 **정수 연산**: `requiredPower(cpuW, gpuW, cfg) = Math.ceil((cpuW + gpuW + cfg.POWER_OTHER_W) * cfg.POWER_MARGIN_PCT / 100)`. 기본 `POWER_OTHER_W=100`, `POWER_MARGIN_PCT=130`. (소수 곱셈 오차 때문에 경계값 테스트가 깨지지 않게.)

## 6. 견적 상태와 업무 규칙

```
(없음) ──작성──▶ DRAFT ──공개(C1~C8 전부 통과)──▶ PUBLISHED ──검토 저장 시 승인≥N & 이의=0──▶ VERIFIED
                  ▲                                   │                                          │
                  └──── 작성자 부품 변경: version+1, 상태 DRAFT, 기존 리뷰 valid=0 ◀────────────────┘
DRAFT·PUBLISHED·VERIFIED ──ADMIN 숨김(사유 필수)──▶ HIDDEN (종료 상태, 이후 모든 변경 409)
```

| ID | 규칙 |
|---|---|
| BR-01 | 가입 역할은 항상 USER. 요청 본문에 `role` 있으면 400 |
| BR-02 | 견적당 종류별 1개. `quantity`는 RAM만 1~8, 나머지는 반드시 1 |
| BR-03 | 비활성 부품은 **새로** 담을 수 없음(400 `PART_INACTIVE`). 이미 담겨 있던 같은 부품은 유지 가능 |
| BR-04/05 | 공개는 **트랜잭션 안에서 최신 부품 스펙을 다시 읽어** C1~C8 전부 통과해야 함 |
| BR-06 | 본인 견적 검토 불가 (403) |
| BR-07 | 같은 리뷰어 × 같은 version 1회 (409 `DUPLICATE_REVIEW`, UNIQUE 위반도 409로 변환) |
| BR-08 | 검토 요청의 `buildVersion !== builds.version` → 409 `STALE_VERSION` |
| BR-09 | 인증 조건: 현재 version의 `valid=1` 리뷰 중 APPROVE ≥ `REQUIRED_APPROVALS`(기본 2) **그리고** OBJECT = 0 |
| BR-10 | 부품 변경은 **항상** version +1. PUBLISHED·VERIFIED였으면 추가로 상태 DRAFT + 그 견적 리뷰 전부 `valid=0` |
| BR-11 | HIDDEN은 종료 상태. 부품 변경·공개·검토·숨김 모두 409 |
| BR-12 | 삭제는 DRAFT **이고 리뷰가 한 건도 없을 때만** 실제 DELETE. 아니면 409 |
| BR-13 | 부품은 비활성화만 |
| BR-14 | 숨김 사유 5~200자 필수 |
| BR-15 | 이력은 성공한 변경만, INSERT 전용 |
| BR-16 | 검사 순서 **401 → 400 → 404 → 403 → 409(상태) → 409(중복·버전) → 422(호환)** |
| BR-17 | 호환 검사는 8개 전부 평가 |
| 추가 | VERIFIED 견적에는 추가 검토를 받지 않는다 (PUBLISHED만 검토 가능 → 그 외 409) |
| 추가 | 남의 DRAFT·HIDDEN 상세·검사·이력 요청 → 403 (비로그인은 401) |
| 추가 | 역할 변경 API는 USER↔REVIEWER만. 대상이 ADMIN이면 409 |

### 이력 기록 규칙

| 행위 | action | from → to | version | note |
|---|---|---|---|---|
| 작성 | CREATE | null → DRAFT | 1 | — |
| DRAFT 부품 변경 | UPDATE_PARTS | DRAFT → DRAFT | 새 version | — |
| 공개·인증 견적 부품 변경 | REVERT_TO_DRAFT | PUBLISHED/VERIFIED → DRAFT | 새 version | `리뷰 n건 무효` |
| 공개 | PUBLISH | DRAFT → PUBLISHED | 현재 | — |
| 검토 | REVIEW | PUBLISHED → PUBLISHED | 현재 | `APPROVE` / `OBJECT` |
| 인증 (같은 트랜잭션) | VERIFY | PUBLISHED → VERIFIED | 현재 | — |
| 숨김 | HIDE | 이전 → HIDDEN | 현재 | 사유 |

## 7. 트랜잭션과 동시성 (MySQL 핵심)

```js
// src/db.js
export async function withTx(pool, fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}
```

- 상태를 바꾸는 서비스 함수(부품 변경, 공개, 검토, 숨김, 삭제)는 **전부 `withTx` 안에서** 시작하자마자 `SELECT ... FROM builds WHERE id=? FOR UPDATE`로 견적 행을 잠근 뒤, 그 잠근 값으로 404/403/409를 판정한다. 잠그기 전에 읽은 값으로 판정하지 않는다.
  - 이유: 리뷰어 두 명이 동시에 마지막 승인을 보내면 둘 다 "승인 1건"을 읽고 인증을 놓치거나, 부품 변경과 검토가 엇갈려 예전 version에 리뷰가 붙는 일을 막는다.
- 검토 INSERT의 `ER_DUP_ENTRY`(errno 1062) → `409 DUPLICATE_REVIEW`. 가입 중복도 같은 방식으로 409.
- 트랜잭션 묶음:
  - 부품 변경: `DELETE build_parts` → `INSERT build_parts` → `UPDATE builds(version, status)` → (공개 상태였으면) `UPDATE reviews SET valid=0` → `INSERT history`
  - 공개: 잠금 → 최신 부품 JOIN 조회 → `checkCompatibility` → 실패면 `throw 422`(롤백, 아무것도 안 바뀜) → `UPDATE builds` → `INSERT history`
  - 검토: 잠금 → 검사 → `INSERT reviews` → `INSERT history(REVIEW)` → 집계 → 조건 충족 시 `UPDATE builds(VERIFIED)` + `INSERT history(VERIFY)`
- repository 함수는 항상 `conn`을 첫 인자로 받는다. 트랜잭션 안에서 `pool.query`를 섞어 쓰지 않는다.

## 8. API

공통: JSON, `/api` 응답은 `Cache-Control: no-store`. 에러 본문 `{ code, message, details? }`. 401엔 `WWW-Authenticate: Bearer`. 500은 내부 메시지를 숨기고 `INTERNAL_ERROR`.

| 메서드 | 경로 | 권한 | 요청 | 성공 | 주요 실패 |
|---|---|---|---|---|---|
| GET | `/api/health` | 공개 | — | 200 `{status:'ok', db:'ok'}` | — |
| POST | `/api/auth/signup` | 공개 | `{username, password}` (`^[a-z0-9_]{4,20}$`, 8~64자) | 201 user | 400, 409 `DUPLICATE_USERNAME` |
| POST | `/api/auth/login` | 공개 | `{username, password}` | 200 `{accessToken, user}` | 401 `INVALID_CREDENTIALS` |
| GET | `/api/me` | 로그인 | — | 200 user | 401 |
| GET | `/api/parts?category=&all=1` | 공개 | — | 200 활성 부품 (`all=1`은 ADMIN만 비활성 포함) | 400 |
| POST | `/api/parts` | ADMIN | `{category, name, brand, price, ...그 종류의 스펙}` | 201 part | 400(다른 종류 스펙·누락), 403 |
| PATCH | `/api/parts/:id` | ADMIN | 부분 수정, `active` 포함. `category` 변경 불가 | 200 part | 400, 403, 404 |
| POST | `/api/compat/check` | 공개 | `{items:[{category, partId, quantity?}]}` | 200 compat 결과 (비활성 부품도 거절 없이 C8 실패로 표시) | 400 |
| GET | `/api/builds?status=&search=&page=` | 공개 | status ∈ PUBLISHED/VERIFIED, search ≤ 50자, page ≥ 1 | 200 `{items, page, pageSize:20, total}` (PUBLISHED·VERIFIED만) | 400 |
| GET | `/api/builds/mine` | 로그인 | — | 200 내 견적 전체 | 401 |
| POST | `/api/builds` | 로그인 | `{title}` 1~60자(trim) | 201 build, `Location` 헤더 | 400 |
| GET | `/api/builds/:id` | 공개 (DRAFT·HIDDEN은 작성자·ADMIN) | — | 200 상세(§8.1) | 403, 404 |
| PUT | `/api/builds/:id/parts` | 작성자 | `{items:[...]}` 전체 교체 (0~6개) | 200 상세 | 400(BR-02/03), 403, 404, 409(HIDDEN) |
| DELETE | `/api/builds/:id` | 작성자 | — | 204 | 403, 404, 409(BR-12) |
| POST | `/api/builds/:id/publish` | 작성자 | 본문 없음 | 200 상세 | 403, 404, 409, **422 `INCOMPATIBLE` + details=8개 결과** |
| POST | `/api/builds/:id/reviews` | REVIEWER | `{verdict, comment?, buildVersion}` OBJECT면 comment 5자↑ 필수 | 201 상세 | 400, 403, 404, 409(상태·STALE_VERSION·DUPLICATE_REVIEW) |
| POST | `/api/builds/:id/hide` | ADMIN | `{reason}` 5~200자 | 200 상세 | 400, 403, 404, 409 |
| GET | `/api/builds/:id/history` | 작성자·ADMIN | — | 200 이력 배열(id 오름차순, actor username 포함) | 403, 404 |
| GET | `/api/users` | ADMIN | — | 200 회원 목록(해시 제외) | 403 |
| PATCH | `/api/users/:id/role` | ADMIN | `{role}` ∈ USER/REVIEWER | 200 user | 400, 403, 404, 409(대상 ADMIN) |

### 8.1 견적 응답 모양

```json
{
  "id": 3, "userId": 5, "author": "user1", "title": "게이밍 150만원",
  "status": "PUBLISHED", "version": 2, "hiddenReason": null,
  "totalPrice": 1233000, "approvals": 1, "requiredApprovals": 2,
  "createdAt": "...", "updatedAt": "...",
  "items": [{ "category": "CPU", "quantity": 1, "part": { "id": 1, "name": "...", "brand": "...", "price": 259000, "active": true, "socket": "AM5", ... } }],
  "compat": { "ok": true, "results": [ ... 8개 ... ] },
  "reviews": [{ "id": 1, "reviewerId": 2, "reviewer": "reviewer1", "buildVersion": 2, "verdict": "APPROVE", "comment": "", "valid": true, "createdAt": "..." }]
}
```

목록 항목은 `items/compat/reviews` 없이 나머지 필드만. `approvals` = 현재 version의 valid APPROVE 수.

## 9. 시드 데이터

- 계정 6개: `admin`(ADMIN), `reviewer1~3`(REVIEWER), `user1~2`(USER). 공통 비밀번호는 `SEED_PASSWORD` 환경변수. **`NODE_ENV=production`에서 비어 있으면 서버 시작 실패.** 개발 기본값은 코드에만 두고 README에는 "src/db.js 참고"라고만 쓴다.
- 부품 38건 (CPU 8, MB 8, RAM 4, GPU 7, PSU 6, CASE 5), 그중 GPU 1건 `active=0`. 소켓(AM5/AM4/LGA1700), DDR4/DDR5, ITX/mATX/ATX, 짧은·긴 GPU를 섞어 **비호환 조합을 시연할 수 있게**. 이전 베이스의 `seed-parts.js`가 있으면 그대로 사용.
- 시연용 견적 3개를 같이 시드: ① user1의 VERIFIED 견적(reviewer1·2 승인), ② user2의 PUBLISHED 견적(승인 1), ③ user1의 DRAFT 비호환 견적(C2·C3 실패). 시드도 이력 행을 남긴다.
- 시드는 `users`가 비어 있을 때만 실행.

## 10. 테스트 (필수 목록)

- 단위: DB 없이 `compat.js`만. 통합: `TEST_DATABASE_URL`(예: `mysql://root:...@127.0.0.1:3307/pcbuild_test`)의 DB를 **각 테스트 시작 시 TRUNCATE + 시드**, 서버는 `listen(0)`.
- `npm test`가 단위+통합 전부, `npm run test:unit`은 단위만.
- 테스트 이름에 ID를 붙인다 (보고서 표와 1:1 매칭).

| ID | 시나리오 | 기대 |
|---|---|---|
| U1~U12 | C1~C8 규칙별 통과 1 + 실패 1, C4·C5·C6·C7 경계값(같으면 통과), 판정 불가(null), 8개 전부 반환, C7 정수 올림 | 순수 함수 결과 |
| A1 | 가입→로그인→/me, 역할 USER, 응답에 해시 없음 | 201/200 |
| A2 | 가입 본문에 role:'ADMIN' | 400, 행 없음 |
| A3 | 저장된 password_hash가 평문과 다르고 bcrypt 형식 | — |
| A4 | 중복 아이디 409, 형식 오류 400, 틀린 비번 401 | — |
| A5 | 토큰 없음/위조 토큰 | 401 |
| P1 | 부품 목록에 비활성 제외, `all=1`은 ADMIN만 효과 | — |
| P2 | USER가 부품 등록 → 403, 행 수 그대로 | — |
| P3 | 다른 종류 스펙·필수 스펙 누락 | 400 |
| B1~B4 | 작성(DRAFT, v1, 이력 CREATE), 제목 공백 400, 부품 담기 v+1, 남의 견적 변경 403 + 데이터 유지 | — |
| B5 | 종류 중복 / 종류 불일치 / RAM 외 수량 2 | 400 |
| B6 | 비활성 부품 새로 담기 400 `PART_INACTIVE`, 기존 구성 유지 | — |
| B7 | 담긴 뒤 비활성화된 부품은 유지 가능, 결과에 C8 실패 | 200 |
| B8 | 남의 DRAFT 상세 403, 비로그인 401, ADMIN 200 | — |
| B9 | 공개 목록에 DRAFT 없음, 페이지 크기 20 | — |
| B10 | DRAFT 삭제 → 부품·이력 CASCADE / 공개 이력 있는 견적 삭제 409 | — |
| F1 | 호환 통과 DRAFT 공개 → PUBLISHED, 목록 노출, 이력 PUBLISH | 200 |
| F2 | 비호환 공개 → 422 + details에서 실패 규칙 C2·C3, 상태 DRAFT 유지 | 422 |
| F3 | 남의 견적 공개 403, 재공개 409 | — |
| F4 | 공개 직전 부품 비활성화 → 공개 422 (C8) | 422 |
| F5 | 승인 1명 → PUBLISHED, 2명 → VERIFIED, 이력 REVIEW·REVIEW·VERIFY | — |
| F6 | 이의 1 + 승인 2 → 인증 안 됨 | PUBLISHED |
| F7 | USER 검토 403, 리뷰어 본인 견적 403, reviews 0행 | — |
| F8 | 같은 리뷰어 같은 version 두 번 → 409, 리뷰 1행 | — |
| F9 | 예전 buildVersion 검토 → 409 `STALE_VERSION` | — |
| F10 | **실패 주입**: 두 번째 승인 때 VERIFY 이력 INSERT 실패 → 500, reviews 1행 그대로, 상태 PUBLISHED | 롤백 |
| F11 | **동시성**: 같은 리뷰어가 같은 검토 `Promise.all` 2회 → 201 하나 + 409 하나, 리뷰 1행 | — |
| F12 | **동시성**: 리뷰어 2명이 동시에 마지막 승인 → 최종 VERIFIED, VERIFY 이력 정확히 1행 | — |
| F13 | VERIFIED 견적 부품 변경 → DRAFT, version+1, valid 리뷰 0 | 200 |
| F14 | 수정 후 재공개 → 예전 승인 안 셈, 다시 2명 승인해야 VERIFIED | — |
| F15 | **실패 주입**: VERIFIED 수정 중 REVERT_TO_DRAFT 이력 INSERT 실패 → 부품·상태·version·리뷰 valid 전부 원래대로 | 롤백 |
| F16 | 숨김: 사유 없음 400, USER 403, 성공 시 목록에서 사라짐, 이후 부품 변경 409, 재숨김 409 | — |
| F17 | 이력: 작성자·ADMIN 200, 타인 403 | — |
| F18 | 리뷰어 해제 직후 같은 토큰으로 검토 → 403 | — |
| F19 | 역할 변경 대상이 ADMIN → 409 | — |

실패 주입은 과제 2와 같은 **트리거 방식**:
```sql
CREATE TRIGGER fail_verify BEFORE INSERT ON build_history FOR EACH ROW
BEGIN IF NEW.action = 'VERIFY' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected failure'; END IF; END
```
테스트는 root로 접속(트리거 생성 권한), 테스트 끝에 `DROP TRIGGER IF EXISTS`.

## 11. 구현 단계 (순서대로, 단계마다 커밋)

각 단계 끝에: 검증 명령 실행 → 통과 확인 → `docs/evidence/`에 로그 저장 → 커밋 → `docs/AI_USAGE.md` 갱신.

| 단계 | 내용 | 완료 기준 |
|---|---|---|
| P0 | `docker-compose.yml`의 `db` + 로컬 테스트 DB, `.env.example`, 패키지 설치 | `docker compose up -d db` 후 `mysql` 접속 OK |
| P1 | schema.sql, db.js(풀·ensureSchema·seed·withTx), auth, parts API, health | `curl /api/health` → db ok, A1~A5·P1~P3 통과 |
| P2 | compat.js + 단위 테스트 | `npm run test:unit` 전부 통과 → `docs/evidence/01-unit.log` |
| P3 | 견적 CRUD, DRAFT 부품 변경, compat/check, 목록·상세 | B1~B10 통과 |
| P4 | 공개·검토·자동 인증·수정 되돌림·숨김·이력·역할 (§6, §7) | F1~F19 통과 → `docs/evidence/02-all.log` |
| P5 | 화면 (§13) | `npm run build` 성공, 브라우저로 핵심 흐름 수동 확인 |
| P6 | Dockerfile, compose `app`, README(§14) | `docker compose up -d --build` → 다른 기기에서 로그인~인증까지 |

P4의 F10·F15(실패 주입)는 **트랜잭션으로 감싸기 전에 한 번 돌려서 실패하는 로그**를 `docs/evidence/03-no-tx.log`로 남긴 뒤 감싼다 (보고서 전/후 비교용).

## 12. 설계서와 달라진 점 (보고서 반영용)

| 항목 | 설계서 | 구현 | 이유 |
|---|---|---|---|
| DB | SQLite 또는 MySQL 미정 | MySQL 8.4 + mysql2 풀 | 실제 서비스 구성, compose로 DB까지 기동(NFR-08) |
| 동시성 | UNIQUE로 중복만 방어 | `SELECT … FOR UPDATE`로 견적 행 잠금 + UNIQUE | 비동기 커넥션에서 마지막 승인 동시 도착 시 인증 누락 방지 |
| build_history | version 컬럼 없음 | `version` 추가 | 어느 버전에서 일어난 변경인지 추적 |
| builds | 숨김 사유 위치 미정 | `hidden_reason` 컬럼 + 이력 note | 상세 화면에 사유 표시 |
| BR-12 삭제 | DRAFT면 삭제 | DRAFT **이고 리뷰 0건**일 때만 | 되돌려진 DRAFT엔 리뷰가 남아 있음(FK) |
| 검토 대상 | PUBLISHED | PUBLISHED만 (VERIFIED 추가 검토 없음) | 인증 취소 규칙을 단순하게 유지 |
| 호환 실패 코드 | 400/422 미정 | 422 `INCOMPATIBLE` | 형식은 맞지만 규칙상 불가 |
| C7 숫자 | 미정 | 기타 100W, 여유율 130% (정수 %) | 경계값 테스트의 소수 오차 방지 |
| N | 2로 확정할지 미정 | 2 (환경변수로 변경 가능) | 리뷰어 3명 시드로 승인2+이의1 시연 |
| 부품 필드 이름 | 미정 | API·응답 모두 DB 컬럼 그대로 snake_case (`memory_type`, `power_w` …) | compat.js가 parts 행을 그대로 받음, 변환 코드 불필요 |
| 400/403 순서 (ADMIN 전용 API) | BR-16은 400이 403보다 앞 | 역할 검사(403)를 본문 검사(400)보다 먼저. 단 PATCH `/api/parts/:id`의 종류별 스펙 검사는 부품을 읽어야 해서 404 뒤 | 권한 없는 사용자에게 검증 상세를 보여주지 않음 |
| 부품 변경(PUT parts)의 400 | BR-16은 400이 404보다 앞 | 모양 검사(종류 중복·수량·형식)는 404 앞, DB를 읽어야 아는 검사(없는 부품·종류 불일치·PART_INACTIVE)는 잠금 → 404 → 403 → 409(HIDDEN) 뒤 | 잠근 뒤 읽은 값으로만 판정해야 함 (§7). 없는 부품은 400 `PART_NOT_FOUND` |
| 시연용 견적 3개 시드 | §9 | `seed()`는 계정·부품만, 견적 3개는 `seedDemoBuilds()`가 따로 넣음 (server.js·reset-db.js가 호출). 테스트 DB는 계정·부품만 시드하고 S1 테스트가 `seedDemoBuilds`를 직접 검증 | 시드가 견적 SQL에 의존. B·F 테스트가 "빈 견적 목록"에서 시작해야 함 |
| 검토 권한 | REVIEWER (ADMIN 포함 여부 미정) | REVIEWER만 검토 가능, ADMIN은 403 | §8 표의 권한 칸을 그대로 따름. 이 규칙을 바꾸려면 요구사항 확인 필요 |
| DB 인증 방식 | 미정 | mysql2의 `allowPublicKeyRetrieval`을 loopback 접속이거나 `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=1`(compose의 app만 설정)일 때만 켬 | MySQL 8.4 `caching_sha2_password` 첫 인증이 TLS 없이는 공개키 조회를 요구함. 내부망 밖 DB에는 기본값(차단)을 유지 |
| 상태 409 코드 | 미정 | 숨김은 `BUILD_HIDDEN`, 그 외 상태 불일치는 `INVALID_STATE`, 삭제 불가는 `BUILD_NOT_DELETABLE`, ADMIN 대상 역할 변경은 `CANNOT_CHANGE_ADMIN` | 화면이 코드로 분기할 수 있게 |

## 13. 화면 (React)

| 경로 | 화면 | 핵심 |
|---|---|---|
| `/` | 공개 견적 목록 | 상태 필터, 제목 검색, 페이지 (URL 쿼리에 유지) |
| `/login` | 로그인·가입 탭 | 에러 메시지 그대로 표시 |
| `/mine` | 내 견적 | 새 견적 만들기, 상태 배지, DRAFT 삭제 |
| `/builds/:id/edit` | 편집기 | 종류별 select, RAM 수량, **선택 바뀔 때마다 `/api/compat/check` 250ms 디바운스로 8개 결과 실시간 표시**, 총액, 공개·인증 견적 저장 시 confirm("DRAFT로 돌아가고 리뷰 무효") |
| `/builds/:id` | 상세 | 부품표, 호환 패널(통과●/실패✕/판정불가○), 리뷰(현재 version만 + 무효 리뷰 수), 작성자: 편집·공개 버튼, 422면 실패 규칙 패널, 리뷰어: 검토 폼(buildVersion 자동 첨부), ADMIN: 숨김 폼, 작성자·ADMIN: 이력 표 |
| `/admin/parts` | 부품 관리 | 종류 탭, 종류별 스펙 입력칸, 활성/비활성 토글 |
| `/admin/users` | 회원 관리 | 리뷰어 지정·해제 |

- API는 상대 경로 `/api/...`만 사용 (배포 시 localhost 호출 금지). 개발은 Vite proxy `/api → 127.0.0.1:3000`.
- 토큰은 localStorage, 401 받으면 토큰 삭제 후 로그인 화면.
- 버튼 숨김은 편의일 뿐, 모든 권한은 서버가 최종 판단.

## 14. 배포·README

- `docker-compose.yml`
  - `db`: `mysql:8.4`, 환경변수 `MYSQL_ROOT_PASSWORD/MYSQL_DATABASE/MYSQL_USER/MYSQL_PASSWORD`, 볼륨 `db-data:/var/lib/mysql`, healthcheck `mysqladmin ping`. **외부 포트 공개 안 함** (로컬 개발용 오버라이드 파일에서만 `127.0.0.1:3307:3306`).
  - `app`: 멀티 스테이지(1단계 client 빌드, 2단계 `npm ci --omit=dev`), `depends_on: db: condition: service_healthy`, `ports: "${HOST_PORT:-8080}:3000"`, `HOST=0.0.0.0`, `restart: unless-stopped`, non-root `USER node`.
  - app 시작 시 DB 연결 재시도(최대 30초) 후 ensureSchema → 비어 있으면 seed.
  - 환경변수 전달: `db`는 `MYSQL_DATABASE=${DB_NAME}`, `MYSQL_USER=${DB_USER}`, `MYSQL_PASSWORD=${DB_PASSWORD}`, `MYSQL_ROOT_PASSWORD=${MYSQL_ROOT_PASSWORD}`로 `.env` 값을 받는다. `app`은 `environment`로 `DB_HOST=db`, `DB_PORT=3306`을 덮어쓴다 (`.env`의 로컬용 값과 무관하게 컨테이너 내부 주소 사용).
  - 테스트 DB `pcbuild_test`는 compose가 만들지 않는다. 테스트 헬퍼가 root로 접속해 `CREATE DATABASE IF NOT EXISTS pcbuild_test`를 실행한다.
- `.env.example` (값 비움, 설명 주석): `SEED_PASSWORD`, `JWT_SECRET`(32자↑), `DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME`, `MYSQL_ROOT_PASSWORD`, `HOST_PORT`, `REQUIRED_APPROVALS`, `POWER_OTHER_W`, `POWER_MARGIN_PCT`, `TEST_DATABASE_URL`.
- README 필수 항목(과제 요구): 서비스 소개, 사용 기술, 설치·실행(로컬/Docker), 환경변수 표, DB 초기화·예시 데이터, 테스트 실행 방법, 주요 API 표, 폴더 구조. 배포 주소·테스트 계정 비밀번호는 쓰지 않는다 (LMS 제출).
- JCloud VM이 메모리 1GB 이하면 MySQL에 `--innodb-buffer-pool-size=128M` 같은 축소 옵션을 compose `command`에 둔다.

## 15. 하지 말 것

- `.env`, 실제 비밀번호, JWT 키를 커밋하지 않는다. 로그·응답에 password_hash·토큰을 남기지 않는다.
- 권한·상태 판정을 프론트에만 두지 않는다.
- 트랜잭션 안에서 잠그기 전에 읽은 값으로 판정하지 않는다.
- 문자열 이어붙이기로 SQL을 만들지 않는다 (`?` 플레이스홀더만, ORDER/LIMIT 숫자는 검증 후).
- 범위 밖 기능(댓글, 알림, 가격 비교, 쿨러·SSD 규칙, 리뷰어 자동 승급)을 추가하지 않는다.
- 테스트를 통과시키려고 테스트 기대값을 바꾸지 않는다. 명세와 테스트가 충돌하면 멈추고 사람에게 묻는다.
