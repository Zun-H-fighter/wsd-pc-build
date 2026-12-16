// 통합 테스트: 인증(A), 부품(P). 견적(B)은 P3에서 추가.
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { startTestServer } from './helpers.js';

let t;
before(async () => { t = await startTestServer(); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const count = async (sql, params = []) => (await t.pool.query(sql, params))[0][0].n;

const NEW_CPU = { category: 'CPU', name: 'Test CPU', brand: 'Test', price: 100000, socket: 'AM5', power_w: 65 };

describe('health', () => {
  it('H1 health는 db ok', async () => {
    const r = await t.api('GET', '/api/health');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { status: 'ok', db: 'ok' });
    assert.equal(r.headers.get('cache-control'), 'no-store');
  });
});

describe('인증', () => {
  it('A1 가입→로그인→/me, 역할 USER, 응답에 해시 없음', async () => {
    const s = await t.api('POST', '/api/auth/signup', { body: { username: 'newuser', password: 'password123' } });
    assert.equal(s.status, 201);
    assert.equal(s.body.role, 'USER');
    assert.equal(JSON.stringify(s.body).includes('password'), false);
    const l = await t.api('POST', '/api/auth/login', { body: { username: 'newuser', password: 'password123' } });
    assert.equal(l.status, 200);
    assert.ok(l.body.accessToken);
    assert.equal(JSON.stringify(l.body).includes('password_hash'), false);
    const me = await t.api('GET', '/api/me', { token: l.body.accessToken });
    assert.equal(me.status, 200);
    assert.equal(me.body.username, 'newuser');
    assert.equal(me.body.role, 'USER');
  });

  it('A2 가입 본문에 role:ADMIN → 400, 행 없음', async () => {
    const r = await t.api('POST', '/api/auth/signup', { body: { username: 'sneaky', password: 'password123', role: 'ADMIN' } });
    assert.equal(r.status, 400);
    assert.equal(await count('SELECT COUNT(*) AS n FROM users WHERE username = ?', ['sneaky']), 0);
  });

  it('A3 password_hash는 평문과 다르고 bcrypt 형식', async () => {
    await t.api('POST', '/api/auth/signup', { body: { username: 'hashcheck', password: 'password123' } });
    const [[row]] = await t.pool.query('SELECT password_hash FROM users WHERE username = ?', ['hashcheck']);
    assert.notEqual(row.password_hash, 'password123');
    assert.match(row.password_hash, /^\$2[aby]\$10\$/);
  });

  it('A4 중복 409, 형식 오류 400, 틀린 비번 401', async () => {
    const dup = await t.api('POST', '/api/auth/signup', { body: { username: 'user1', password: 'password123' } });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'DUPLICATE_USERNAME');
    for (const body of [
      { username: 'ab', password: 'password123' },
      { username: 'UPPERCASE', password: 'password123' },
      { username: 'validname', password: 'short' },
      { username: 'validname' },
    ]) {
      assert.equal((await t.api('POST', '/api/auth/signup', { body })).status, 400);
    }
    const bad = await t.api('POST', '/api/auth/login', { body: { username: 'user1', password: 'wrong-password' } });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.code, 'INVALID_CREDENTIALS');
  });

  it('A5 토큰 없음/위조 토큰 → 401', async () => {
    const none = await t.api('GET', '/api/me');
    assert.equal(none.status, 401);
    assert.equal(none.headers.get('www-authenticate'), 'Bearer');
    const forged = jwt.sign({ sub: '1' }, 'another-secret-another-secret-123456', { algorithm: 'HS256' });
    assert.equal((await t.api('GET', '/api/me', { token: forged })).status, 401);
    assert.equal((await t.api('GET', '/api/me', { token: 'garbage' })).status, 401);
  });
});

describe('부품', () => {
  it('P1 목록은 비활성 제외, all=1은 ADMIN만 효과', async () => {
    const pub = await t.api('GET', '/api/parts');
    assert.equal(pub.status, 200);
    assert.equal(pub.body.length, 37);
    assert.ok(pub.body.every((p) => p.active === true));
    const userAll = await t.api('GET', '/api/parts?all=1', { token: await t.as('user1') });
    assert.equal(userAll.body.length, 37);
    const anonAll = await t.api('GET', '/api/parts?all=1');
    assert.equal(anonAll.body.length, 37);
    const adminAll = await t.api('GET', '/api/parts?all=1', { token: await t.as('admin') });
    assert.equal(adminAll.body.length, 38);
    assert.equal(adminAll.body.filter((p) => !p.active).length, 1);
    const gpus = await t.api('GET', '/api/parts?category=GPU');
    assert.ok(gpus.body.every((p) => p.category === 'GPU'));
    assert.equal((await t.api('GET', '/api/parts?category=XXX')).status, 400);
  });

  it('P2 USER가 부품 등록 → 403, 행 수 그대로', async () => {
    const before = await count('SELECT COUNT(*) AS n FROM parts');
    const r = await t.api('POST', '/api/parts', { token: await t.as('user1'), body: NEW_CPU });
    assert.equal(r.status, 403);
    assert.equal(await count('SELECT COUNT(*) AS n FROM parts'), before);
    assert.equal((await t.api('POST', '/api/parts', { body: NEW_CPU })).status, 401);
  });

  it('P3 다른 종류 스펙·필수 스펙 누락 → 400, ADMIN 정상 등록 201', async () => {
    const token = await t.as('admin');
    const before = await count('SELECT COUNT(*) AS n FROM parts');
    const wrongSpec = await t.api('POST', '/api/parts', { token, body: { ...NEW_CPU, memory_type: 'DDR5' } });
    assert.equal(wrongSpec.status, 400);
    const { power_w, ...missing } = NEW_CPU;
    assert.equal((await t.api('POST', '/api/parts', { token, body: missing })).status, 400);
    assert.equal((await t.api('POST', '/api/parts', { token, body: { ...NEW_CPU, price: -1 } })).status, 400);
    assert.equal(await count('SELECT COUNT(*) AS n FROM parts'), before);

    const ok = await t.api('POST', '/api/parts', { token, body: NEW_CPU });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.active, true);
    assert.equal(ok.body.memory_type, null);
  });

  it('P3b PATCH: 비활성화, category 변경 400, 다른 종류 스펙 400, 없는 id 404', async () => {
    const token = await t.as('admin');
    const [[cpu]] = await t.pool.query("SELECT id FROM parts WHERE category = 'CPU' LIMIT 1");
    const off = await t.api('PATCH', `/api/parts/${cpu.id}`, { token, body: { active: false } });
    assert.equal(off.status, 200);
    assert.equal(off.body.active, false);
    assert.equal((await t.api('PATCH', `/api/parts/${cpu.id}`, { token, body: { category: 'GPU' } })).status, 400);
    assert.equal((await t.api('PATCH', `/api/parts/${cpu.id}`, { token, body: { length_mm: 300 } })).status, 400);
    assert.equal((await t.api('PATCH', '/api/parts/999999', { token, body: { price: 1 } })).status, 404);
    assert.equal((await t.api('PATCH', `/api/parts/${cpu.id}`, { token: await t.as('user1'), body: { price: 1 } })).status, 403);
  });
});

// ---------- 견적 (P3) ----------
const partId = async (name) => (await t.pool.query('SELECT id FROM parts WHERE name = ?', [name]))[0][0].id;
const userId = async (name) => (await t.pool.query('SELECT id FROM users WHERE username = ?', [name]))[0][0].id;

// 서로 호환되는 구성 (필요 전력 364W ≤ 600W)
async function goodItems() {
  return [
    { category: 'CPU', partId: await partId('Ryzen 5 7600') },
    { category: 'MB', partId: await partId('PRIME B650M-A') },
    { category: 'RAM', partId: await partId('DDR5 5600 16GB'), quantity: 2 },
    { category: 'GPU', partId: await partId('RTX 4060 Ventus 2X') },
    { category: 'PSU', partId: await partId('600W 80+ Bronze') },
    { category: 'CASE', partId: await partId('M2 mATX') },
  ];
}

async function createDraft(username = 'user1', title = '테스트 견적') {
  const r = await t.api('POST', '/api/builds', { token: await t.as(username), body: { title } });
  assert.equal(r.status, 201);
  return r.body;
}
const putParts = async (username, id, items) =>
  t.api('PUT', `/api/builds/${id}/parts`, { token: await t.as(username), body: { items } });
const setStatus = (id, status) => t.pool.query('UPDATE builds SET status = ? WHERE id = ?', [status, id]);

describe('견적', () => {
  it('B1 작성: DRAFT, v1, 이력 CREATE, Location, 내 견적에 보임', async () => {
    const r = await t.api('POST', '/api/builds', { token: await t.as('user1'), body: { title: '  게이밍 150만원  ' } });
    assert.equal(r.status, 201);
    assert.equal(r.body.title, '게이밍 150만원');
    assert.equal(r.body.status, 'DRAFT');
    assert.equal(r.body.version, 1);
    assert.equal(r.headers.get('location'), `/api/builds/${r.body.id}`);
    assert.equal(r.body.compat.results.length, 8);
    const [h] = (await t.pool.query('SELECT * FROM build_history WHERE build_id = ?', [r.body.id]))[0];
    assert.equal(h.action, 'CREATE');
    assert.equal(h.from_status, null);
    assert.equal(h.to_status, 'DRAFT');
    assert.equal(h.version, 1);
    const mine = await t.api('GET', '/api/builds/mine', { token: await t.as('user1') });
    assert.equal(mine.body.length, 1);
    assert.equal((await t.api('GET', '/api/builds/mine')).status, 401);
    assert.equal((await t.api('POST', '/api/builds', { body: { title: 'x' } })).status, 401);
  });

  it('B2 제목이 공백·없음·61자 → 400, 행 없음', async () => {
    const token = await t.as('user1');
    for (const body of [{ title: '   ' }, {}, { title: 'a'.repeat(61) }, { title: 123 }]) {
      assert.equal((await t.api('POST', '/api/builds', { token, body })).status, 400);
    }
    assert.equal(await count('SELECT COUNT(*) AS n FROM builds'), 0);
  });

  it('B3 부품 담기: 호출마다 version+1, 이력 UPDATE_PARTS, 전체 교체, 총액', async () => {
    const b = await createDraft();
    const items = await goodItems();
    const r1 = await putParts('user1', b.id, items);
    assert.equal(r1.status, 200);
    assert.equal(r1.body.version, 2);
    assert.equal(r1.body.status, 'DRAFT');
    assert.equal(r1.body.items.length, 6);
    assert.equal(r1.body.compat.ok, true);
    assert.equal(r1.body.totalPrice, 259000 + 169000 + 59000 * 2 + 389000 + 69000 + 49000);
    const r2 = await putParts('user1', b.id, items.slice(0, 2));
    assert.equal(r2.body.version, 3);
    assert.equal(r2.body.items.length, 2);
    const r3 = await putParts('user1', b.id, []);
    assert.equal(r3.body.version, 4);
    assert.equal(r3.body.items.length, 0);
    const hist = (await t.pool.query('SELECT action, version FROM build_history WHERE build_id = ? ORDER BY id', [b.id]))[0];
    assert.deepEqual(hist.map((h) => `${h.action}:${h.version}`), ['CREATE:1', 'UPDATE_PARTS:2', 'UPDATE_PARTS:3', 'UPDATE_PARTS:4']);
  });

  it('B4 남의 견적 변경 403 + 데이터 유지, 없는 견적 404, 비로그인 401', async () => {
    const b = await createDraft('user1');
    await putParts('user1', b.id, (await goodItems()).slice(0, 1));
    const r = await putParts('user2', b.id, []);
    assert.equal(r.status, 403);
    const [[row]] = await t.pool.query('SELECT version FROM builds WHERE id = ?', [b.id]);
    assert.equal(row.version, 2);
    assert.equal(await count('SELECT COUNT(*) AS n FROM build_parts WHERE build_id = ?', [b.id]), 1);
    assert.equal((await putParts('user1', 999999, [])).status, 404);
    assert.equal((await t.api('PUT', `/api/builds/${b.id}/parts`, { body: { items: [] } })).status, 401);
  });

  it('B5 종류 중복 / 종류 불일치 / RAM 외 수량 2 → 400, 변경 없음', async () => {
    const b = await createDraft();
    const g = await goodItems();
    const cpu = g[0];
    const cases = [
      [cpu, cpu], // 종류 중복
      [{ category: 'GPU', partId: cpu.partId }], // 종류 불일치 (CPU 부품을 GPU 자리에)
      [{ ...cpu, quantity: 2 }], // RAM 외 수량 2
      [{ category: 'RAM', partId: g[2].partId, quantity: 9 }], // 수량 범위
      [{ category: 'CPU', partId: 999999 }], // 없는 부품
      [{ category: 'XXX', partId: 1 }], // 없는 종류
    ];
    for (const items of cases) assert.equal((await putParts('user1', b.id, items)).status, 400, JSON.stringify(items));
    const [[row]] = await t.pool.query('SELECT version FROM builds WHERE id = ?', [b.id]);
    assert.equal(row.version, 1);
    const ram = await putParts('user1', b.id, [g[2]]); // RAM 수량 2는 허용
    assert.equal(ram.status, 200);
  });

  it('B6 비활성 부품 새로 담기 400 PART_INACTIVE, 기존 구성 유지', async () => {
    const b = await createDraft();
    const g = await goodItems();
    await putParts('user1', b.id, g);
    const off = await partId('GTX 1660 SUPER'); // 시드의 판매 중지 GPU
    const r = await putParts('user1', b.id, g.map((i) => (i.category === 'GPU' ? { ...i, partId: off } : i)));
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'PART_INACTIVE');
    const [[row]] = await t.pool.query('SELECT version FROM builds WHERE id = ?', [b.id]);
    assert.equal(row.version, 2); // 실패한 변경은 version도 올리지 않음
    assert.equal(await count("SELECT COUNT(*) AS n FROM build_parts WHERE build_id = ? AND category = 'GPU' AND part_id = ?", [b.id, g[3].partId]), 1);
  });

  it('B7 담긴 뒤 비활성화된 부품은 유지 가능, 결과에 C8 실패', async () => {
    const b = await createDraft();
    const g = await goodItems();
    await putParts('user1', b.id, g);
    const patch = await t.api('PATCH', `/api/parts/${g[3].partId}`, { token: await t.as('admin'), body: { active: false } });
    assert.equal(patch.status, 200);
    const r = await putParts('user1', b.id, g); // 같은 구성을 다시 저장
    assert.equal(r.status, 200);
    const c8 = r.body.compat.results.find((x) => x.rule === 'C8');
    assert.equal(c8.ok, false);
    assert.match(c8.message, /RTX 4060 Ventus 2X/);
    assert.equal(r.body.compat.ok, false);
  });

  it('B8 남의 DRAFT 상세 403, 비로그인 401, 작성자·ADMIN 200, 없는 견적 404', async () => {
    const b = await createDraft('user1');
    const get = (token) => t.api('GET', `/api/builds/${b.id}`, { token });
    assert.equal((await get(await t.as('user2'))).status, 403);
    assert.equal((await get()).status, 401);
    assert.equal((await get(await t.as('user1'))).status, 200);
    assert.equal((await get(await t.as('admin'))).status, 200);
    assert.equal((await t.api('GET', '/api/builds/999999')).status, 404);
    assert.equal((await t.api('GET', '/api/builds/abc')).status, 400);
    await setStatus(b.id, 'HIDDEN');
    assert.equal((await get(await t.as('user2'))).status, 403);
    assert.equal((await get(await t.as('admin'))).status, 200);
    await setStatus(b.id, 'PUBLISHED');
    assert.equal((await get()).status, 200); // 공개 견적은 누구나
  });

  it('B9 공개 목록에 DRAFT 없음, 페이지 크기 20, 필터·검색·잘못된 쿼리', async () => {
    const uid = await userId('user1');
    await t.pool.query("INSERT INTO builds (user_id, title, status) VALUES (?, '초안', 'DRAFT'), (?, '숨김', 'HIDDEN')", [uid, uid]);
    for (let i = 1; i <= 25; i++) {
      await t.pool.query('INSERT INTO builds (user_id, title, status) VALUES (?, ?, ?)', [uid, `공개 견적 ${i}`, i <= 5 ? 'VERIFIED' : 'PUBLISHED']);
    }
    const p1 = await t.api('GET', '/api/builds');
    assert.equal(p1.status, 200);
    assert.equal(p1.body.items.length, 20);
    assert.equal(p1.body.pageSize, 20);
    assert.equal(p1.body.total, 25);
    assert.ok(p1.body.items.every((x) => x.status === 'PUBLISHED' || x.status === 'VERIFIED'));
    assert.equal((await t.api('GET', '/api/builds?page=2')).body.items.length, 5);
    assert.equal((await t.api('GET', '/api/builds?status=VERIFIED')).body.total, 5);
    assert.equal((await t.api('GET', `/api/builds?search=${encodeURIComponent('견적 25')}`)).body.total, 1);
    assert.equal((await t.api('GET', '/api/builds?search=%25')).body.total, 0); // % 는 글자 그대로
    for (const q of ['status=DRAFT', 'page=0', 'page=abc', `search=${'a'.repeat(51)}`]) {
      assert.equal((await t.api('GET', `/api/builds?${q}`)).status, 400, q);
    }
  });

  it('B10 DRAFT 삭제 → 부품·이력 CASCADE / 공개·리뷰 있는 견적 삭제 409 / 타인 403', async () => {
    const b = await createDraft();
    await putParts('user1', b.id, (await goodItems()).slice(0, 2));
    assert.equal((await t.api('DELETE', `/api/builds/${b.id}`, { token: await t.as('user2') })).status, 403);
    const del = await t.api('DELETE', `/api/builds/${b.id}`, { token: await t.as('user1') });
    assert.equal(del.status, 204);
    assert.equal(await count('SELECT COUNT(*) AS n FROM builds WHERE id = ?', [b.id]), 0);
    assert.equal(await count('SELECT COUNT(*) AS n FROM build_parts WHERE build_id = ?', [b.id]), 0);
    assert.equal(await count('SELECT COUNT(*) AS n FROM build_history WHERE build_id = ?', [b.id]), 0);
    assert.equal((await t.api('DELETE', `/api/builds/${b.id}`, { token: await t.as('user1') })).status, 404);

    const pub = await createDraft();
    await setStatus(pub.id, 'PUBLISHED');
    assert.equal((await t.api('DELETE', `/api/builds/${pub.id}`, { token: await t.as('user1') })).status, 409);

    // 되돌려진 DRAFT에 리뷰가 남아 있는 경우 (BR-12)
    const reverted = await createDraft();
    await t.pool.query(
      "INSERT INTO reviews (build_id, reviewer_id, build_version, verdict, valid) VALUES (?, ?, 1, 'APPROVE', 0)",
      [reverted.id, await userId('reviewer1')],
    );
    assert.equal((await t.api('DELETE', `/api/builds/${reverted.id}`, { token: await t.as('user1') })).status, 409);
    assert.equal(await count('SELECT COUNT(*) AS n FROM builds WHERE id = ?', [reverted.id]), 1);
  });

  it('B11 호환 검사(저장 없음, 공개): 통과 구성 ok, 비활성 부품은 C8 실패, 잘못된 요청 400', async () => {
    const good = await t.api('POST', '/api/compat/check', { body: { items: await goodItems() } });
    assert.equal(good.status, 200);
    assert.equal(good.body.ok, true);
    assert.equal(good.body.results.length, 8);
    const off = await partId('GTX 1660 SUPER');
    const bad = await t.api('POST', '/api/compat/check', { body: { items: [{ category: 'GPU', partId: off }] } });
    assert.equal(bad.status, 200);
    assert.equal(bad.body.results.find((r) => r.rule === 'C8').ok, false);
    assert.equal(bad.body.results.find((r) => r.rule === 'C6').ok, null);
    for (const body of [{}, { items: 'x' }, { items: [{ category: 'CPU' }] }, { items: [{ category: 'CPU', partId: 999999 }] }]) {
      assert.equal((await t.api('POST', '/api/compat/check', { body })).status, 400);
    }
    assert.equal(await count('SELECT COUNT(*) AS n FROM builds'), 0);
  });
});
