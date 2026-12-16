# CLAUDE.md

PC 견적 커뮤니티 — 웹서비스설계 Term Project (개인, 202212270 최준혁). 마감 2026-12-18 23:59 KST.
**모든 요구사항·결정은 `docs/SPEC.md`가 기준이다.** 작업 시작 전에 SPEC.md 전체를 읽고, §11 단계 순서대로 진행한다.

## 명령어

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d db   # 로컬 MySQL (127.0.0.1:3307)
npm install && npm --prefix client install
npm run dev              # 서버 :3000 (node --watch)
npm run client:dev       # 화면 :5173 (/api 프록시)
npm test                 # 단위 + 통합 (TEST_DATABASE_URL 필요)
npm run test:unit        # compat 단위만, DB 불필요
npm run db:reset -- --yes
docker compose up -d --build   # 배포 형태 전체 기동
```

## 작업 규칙

1. **단계 단위로 끝낸다.** SPEC §11의 P0→P6 순서. 단계마다 완료 기준 명령을 실제로 실행해 통과를 확인한 뒤 다음 단계로 간다. 실행 안 해본 걸 "완료"라고 보고하지 않는다.
2. **단계마다 커밋**, 메시지 형식: `P3: 견적 CRUD·DRAFT 부품 변경 (AI 작성)`. 사람이 고친 커밋과 구분되도록 AI가 쓴 커밋엔 항상 `(AI 작성)`.
3. **증거 남기기**: 테스트 로그를 `docs/evidence/NN-이름.log`로 저장 (`npm test 2>&1 | tee docs/evidence/02-all.log`). `.gitignore`의 `*.log`에 걸리면 `git add -f`.
4. **`docs/AI_USAGE.md` 갱신**: 단계마다 "AI가 작성한 파일·기능 / 이전 과제에서 재사용한 부분 / 사람이 확인해야 할 점"을 한 줄씩 추가. 사람이 직접 수정·검증한 칸은 비워 둔다 (지어내지 않는다).
5. **설명 가능한 코드**: 작성자가 시연 영상에서 코드를 설명해야 한다.
   - 업무 규칙 검사 줄 옆에 규칙 ID 주석: `// BR-08 오래된 화면에서 온 검토`, `// C5`.
   - 서비스 함수는 SPEC BR-16 순서(404 → 403 → 409 → 422)가 위에서 아래로 읽히게 쓴다.
   - 주석·에러 메시지·UI 문구는 한국어. 식별자는 영어.
   - 추상화 레이어·제네릭 헬퍼를 늘리지 않는다. 라우트 → 서비스 → 리포지토리 3단이면 충분.
6. **결정이 필요하면**: SPEC에 답이 있으면 따른다. 없고 사소하면 가장 단순한 쪽을 고르고 `docs/SPEC.md` §12 표에 한 줄 추가. 업무 규칙이나 API 계약을 바꾸는 결정이면 멈추고 묻는다.
7. 범위 밖 기능 추가 금지 (SPEC §15).

## 보안·비밀정보

- `.env`, 비밀번호, JWT 키, DB 덤프는 커밋 금지. `.env.example`엔 항목 이름과 설명만.
- 시드 비밀번호는 `SEED_PASSWORD` 환경변수. 운영 모드에서 비어 있으면 시작 실패.
- SQL은 `?` 플레이스홀더만.

## 이전 코드

- 과제 2(신청 승인 서비스)의 구조를 따른다: 검사 순서, 트리거 실패 주입 테스트, `tx()` 패턴 → 여기선 비동기 `withTx(pool, async conn => …)`.
- 저장소에 SQLite 베이스(`src/compat.js`, `client/` 등)가 있으면 화면·호환 함수·시드·테스트 시나리오를 재사용하고 DB 계층만 MySQL로 교체한다 (SPEC §0). 재사용한 파일은 AI_USAGE.md에 표시.
