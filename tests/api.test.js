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
