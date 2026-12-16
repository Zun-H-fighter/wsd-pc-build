# AI·재사용 코드 기록

보고서 05 "기여와 자료 활용"의 근거. 과제 안내: "AI가 제안한 코드에서 무엇이 빠져 있어 어떻게 고쳤고, 어떤 테스트로 확인했는지"를 남긴다.

## 1. 설계 단계

| 산출물 | 방식 |
|---|---|
| 설계 틀, 요구분석서, 유스케이스·클래스·순차 다이어그램 | Claude(claude.ai)와 대화로 작성. 사용한 요청은 설계 산출물 부록 7장 |
| 구현 명세 `docs/SPEC.md`, `CLAUDE.md` | 설계 산출물을 바탕으로 Claude가 구현용으로 정리. DB를 MySQL로 정한 것은 본인 결정 |

## 2. 재사용한 이전 코드

| 출처 | 가져온 것 | 바꾼 것과 이유 |
|---|---|---|
| 과제 2 | 검사 순서(401→400→404→403→409), 트리거 실패 주입 테스트, 트랜잭션 패턴 | (단계 진행하며 기록) |
| | | |

## 3. AI(Claude Code)가 작성한 부분 — 단계별

| 단계 | 커밋 | 작성한 파일·기능 | 확인 명령·결과 |
|---|---|---|---|
| P0 | 3247d94 | package.json·의존성(express5, mysql2, jsonwebtoken, bcryptjs), docker-compose.yml(db), docker-compose.dev.yml, .env.example, SPEC §14 환경변수 전달 문구 | `docker compose up -d db` → healthy, 앱 계정으로 mysql 접속 OK(8.4.13), root로 pcbuild_test 생성 확인 |
| P1 | 5b87593 | schema.sql, config/errors/validate/auth/db/repository/app/server.js, seed-parts.js(부품 38건), scripts/reset-db.js, tests/helpers.js, tests/api.test.js(H1·A1~A5·P1~P3·P3b). 사람이 확인할 점: 시드 부품 스펙 값의 현실성, 개발 기본 시드 비밀번호 위치(src/db.js) | `npm test` 10건 pass → docs/evidence/00-p1-api.log, `curl /api/health` 200 db ok → 00-p1-health.log |
| P2 | a438f80 | src/compat.js(C1~C8 순수 함수, requiredPower), tests/compat.test.js(U1~U12). 사람이 확인할 점: C7 올림 경계(U8)와 판정 불가(null) 처리가 설계 의도와 맞는지 | `npm run test:unit` 12건 pass → docs/evidence/01-unit.log |
| P3 | e188625 | src/build-service.js(견적 작성·부품 교체·삭제·목록·상세·호환 검사), repository.js 견적 SQL, validate.js(제목·항목·목록 쿼리), app.js 견적 라우트, tests B1~B11. 사람이 확인할 점: BR-16 순서에서 DB가 필요한 400을 잠금·404·403·409 뒤에 둔 결정(SPEC §12), 되돌려진 DRAFT 삭제 규칙(BR-12) | `npm test` 33건 pass(A·P·B·U) → docs/evidence/02-p3-builds.log |
| P4 | e34ce9f | build-service.js(publish·review·hide·getHistory, 검토 시 자동 인증), repository.js(리뷰·이력·회원 SQL), validate.js(검토·숨김·역할), app.js(공개·검토·숨김·이력·회원 라우트), db.js seedDemoBuilds, tests/flow.test.js(F1~F19·S1). 사람이 확인할 점: ADMIN은 검토 불가로 구현(SPEC §12), F12 동시성 시나리오 해석(동시에 마지막 두 승인이 모두 201), 트랜잭션 전/후 로그 비교 | `npm test` 53건 pass → docs/evidence/02-all.log. withTx를 임시로 트랜잭션 없이 바꿔 F10·F15 실행 시 2건 모두 실패 → docs/evidence/03-no-tx.log (이후 원복) |
| P5 | 53dfea2 | client/ 전체(Vite+React19+react-router: Home·Login·Mine·Editor·Detail·AdminParts·AdminUsers, api.js, AuthContext), app.js의 client/dist 서빙·SPA 폴백. 사람이 확인할 점: **브라우저 수동 확인은 아직 안 함** — 편집기 250ms 디바운스 호환 표시, confirm 창, 422 실패 규칙 패널, 리뷰어 검토 폼, 401 시 로그인 이동을 직접 눌러 확인 필요 | `npm run build` 성공, 서버가 dist 서빙·HTTP 스모크(공개 목록·리뷰→VERIFIED·422·되돌림) 통과 → docs/evidence/04-p5-build.log. `npm test` 53건 pass |
| P6 | (커밋 후 기입) | Dockerfile(멀티 스테이지, USER node), .dockerignore, docker-compose.yml의 app 서비스, README.md, db.js의 allowPublicKeyRetrieval 처리(SPEC §12). 사람이 확인할 점: **다른 기기에서 접속해 로그인~인증까지는 아직 안 함**(이 기기의 127.0.0.1:8080로만 확인), 방화벽·JCloud 배포, VM 메모리 1GB 이하일 때 compose의 MySQL command 주석 해제, README의 실제 배포 주소·계정 비밀번호는 쓰지 않았음 | `docker compose up -d --build` → db healthy, app이 non-root(node)로 기동, `curl :8080/api/health` ok, 핵심 흐름 스모크 통과 → docs/evidence/05-p6-docker.log. `npm test` 53건 pass |

## 4. 직접 확인·수정한 내용 (본인 작성)

| 날짜 | 대상 | 발견한 문제 / 한 일 | 검증 |
|---|---|---|---|
| | | | |
