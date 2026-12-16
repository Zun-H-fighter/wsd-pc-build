// 통합 테스트: 공개→검토→인증→수정→숨김, 트랜잭션·동시성 (F1~F19)
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { seedDemoBuilds } from '../src/db.js';
import { startTestServer } from './helpers.js';

let t;
before(async () => { t = await startTestServer(); });
after(async () => { await t.close(); });
beforeEach(async () => { await t.reset(); });

const count = async (sql, params = []) => (await t.pool.query(sql, params))[0][0].n;
const partId = async (name) => (await t.pool.query('SELECT id FROM parts WHERE name = ?', [name]))[0][0].id;
const userId = async (name) => (await t.pool.query('SELECT id FROM users WHERE username = ?', [name]))[0][0].id;

const swap = (items, category, partId) => items.map((i) => (i.category === category ? { ...i, partId } : i));

// 서로 호환되는 구성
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
// C2(AM5 CPU ↔ LGA1700 보드)·C3(DDR5 ↔ DDR4) 실패
async function badItems() {
  return swap(await goodItems(), 'MB', await partId('PRO B760M-P DDR4'));
}

const post = async (who, path, body) => t.api('POST', path, { token: await t.as(who), body });
const putParts = async (who, id, items) => t.api('PUT', `/api/builds/${id}/parts`, { token: await t.as(who), body: { items } });
const getBuild = async (id, who) => (await t.api('GET', `/api/builds/${id}`, { token: who ? await t.as(who) : undefined })).body;
const review = (who, id, verdict, buildVersion, comment) =>
  post(who, `/api/builds/${id}/reviews`, { verdict, buildVersion, ...(comment ? { comment } : {}) });

async function draftWith(items, owner = 'user1') {
  const b = (await post(owner, '/api/builds', { title: '흐름 테스트' })).body;
  const r = await putParts(owner, b.id, items);
  assert.equal(r.status, 200);
  return r.body; // version 2
}
async function published(owner = 'user1') {
  const b = await draftWith(await goodItems(), owner);
  const r = await post(owner, `/api/builds/${b.id}/publish`);
  assert.equal(r.status, 200);
  return r.body; // PUBLISHED, version 2
}
async function verified() {
  const b = await published();
  assert.equal((await review('reviewer1', b.id, 'APPROVE', b.version)).status, 201);
  const r = await review('reviewer2', b.id, 'APPROVE', b.version);
  assert.equal(r.body.status, 'VERIFIED');
  return r.body;
}
const actions = async (id) =>
  (await t.pool.query('SELECT action FROM build_history WHERE build_id = ? ORDER BY id', [id]))[0].map((h) => h.action);

describe('공개', () => {
  it('F1 호환 통과 DRAFT 공개 → PUBLISHED, 목록 노출, 이력 PUBLISH', async () => {
    const b = await draftWith(await goodItems());
    assert.equal((await t.api('GET', '/api/builds')).body.total, 0);
    const r = await post('user1', `/api/builds/${b.id}/publish`);
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'PUBLISHED');
    assert.equal(r.body.version, 2);
    const list = await t.api('GET', '/api/builds');
    assert.deepEqual(list.body.items.map((x) => x.id), [b.id]);
    const [h] = (await t.pool.query("SELECT * FROM build_history WHERE build_id = ? AND action = 'PUBLISH'", [b.id]))[0];
    assert.equal(h.from_status, 'DRAFT');
    assert.equal(h.to_status, 'PUBLISHED');
    assert.equal(h.version, 2);
  });

  it('F2 비호환 공개 → 422 + details에 실패 규칙 C2·C3, 상태 DRAFT 유지', async () => {
    const b = await draftWith(await badItems());
    const r = await post('user1', `/api/builds/${b.id}/publish`);
    assert.equal(r.status, 422);
    assert.equal(r.body.code, 'INCOMPATIBLE');
    assert.equal(r.body.details.length, 8);
    assert.deepEqual(r.body.details.filter((x) => x.ok === false).map((x) => x.rule), ['C2', 'C3']);
    assert.equal((await getBuild(b.id, 'user1')).status, 'DRAFT');
    assert.equal(await count("SELECT COUNT(*) AS n FROM build_history WHERE build_id = ? AND action = 'PUBLISH'", [b.id]), 0);
    // 부품이 비어 있어도 422 (C1 실패, 나머지는 판정 불가)
    const empty = (await post('user1', '/api/builds', { title: '빈 견적' })).body;
    const e = await post('user1', `/api/builds/${empty.id}/publish`);
    assert.equal(e.status, 422);
    assert.equal(e.body.details[0].ok, false);
  });

  it('F3 남의 견적 공개 403, 재공개 409, 비로그인 401, 없는 견적 404', async () => {
    const b = await draftWith(await goodItems());
    assert.equal((await post('user2', `/api/builds/${b.id}/publish`)).status, 403);
    assert.equal((await t.api('POST', `/api/builds/${b.id}/publish`)).status, 401);
    assert.equal((await post('user1', '/api/builds/999999/publish')).status, 404);
    assert.equal((await post('user1', `/api/builds/${b.id}/publish`)).status, 200);
    const again = await post('user1', `/api/builds/${b.id}/publish`);
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'INVALID_STATE');
  });

  it('F4 공개 직전 부품 비활성화 → 공개 422 (C8)', async () => {
    const items = await goodItems();
    const b = await draftWith(items);
    const off = await t.api('PATCH', `/api/parts/${items[3].partId}`, { token: await t.as('admin'), body: { active: false } });
    assert.equal(off.status, 200);
    const r = await post('user1', `/api/builds/${b.id}/publish`);
    assert.equal(r.status, 422);
    assert.equal(r.body.details.find((x) => x.rule === 'C8').ok, false);
    assert.equal((await getBuild(b.id, 'user1')).status, 'DRAFT');
  });
});

describe('검토와 인증', () => {
  it('F5 승인 1명 → PUBLISHED, 2명 → VERIFIED, 이력 REVIEW·REVIEW·VERIFY', async () => {
    const b = await published();
    const r1 = await review('reviewer1', b.id, 'APPROVE', b.version);
    assert.equal(r1.status, 201);
    assert.equal(r1.body.status, 'PUBLISHED');
    assert.equal(r1.body.approvals, 1);
    const r2 = await review('reviewer2', b.id, 'APPROVE', b.version);
    assert.equal(r2.status, 201);
    assert.equal(r2.body.status, 'VERIFIED');
    assert.equal(r2.body.approvals, 2);
    assert.deepEqual(await actions(b.id), ['CREATE', 'UPDATE_PARTS', 'PUBLISH', 'REVIEW', 'REVIEW', 'VERIFY']);
    assert.equal((await t.api('GET', '/api/builds?status=VERIFIED')).body.total, 1);
  });

  it('F6 이의 1 + 승인 2 → 인증 안 됨', async () => {
    const b = await published();
    assert.equal((await review('reviewer1', b.id, 'OBJECT', b.version)).status, 400); // 사유 없음
    assert.equal((await review('reviewer1', b.id, 'OBJECT', b.version, '그래픽카드 대비 파워가 빠듯함')).status, 201);
    await review('reviewer2', b.id, 'APPROVE', b.version);
    const r = await review('reviewer3', b.id, 'APPROVE', b.version);
    assert.equal(r.status, 201);
    assert.equal(r.body.status, 'PUBLISHED');
    assert.equal(r.body.approvals, 2);
    assert.equal(await count("SELECT COUNT(*) AS n FROM build_history WHERE build_id = ? AND action = 'VERIFY'", [b.id]), 0);
  });

  it('F7 USER 검토 403, 리뷰어 본인 견적 403, reviews 0행', async () => {
    const b = await published();
    assert.equal((await review('user2', b.id, 'APPROVE', b.version)).status, 403);
    assert.equal((await t.api('POST', `/api/builds/${b.id}/reviews`, { body: { verdict: 'APPROVE', buildVersion: b.version } })).status, 401);
    const mine = await published('reviewer1'); // 리뷰어가 쓴 견적
    assert.equal((await review('reviewer1', mine.id, 'APPROVE', mine.version)).status, 403);
    assert.equal(await count('SELECT COUNT(*) AS n FROM reviews'), 0);
  });

  it('F8 같은 리뷰어 같은 version 두 번 → 409, 리뷰 1행', async () => {
    const b = await published();
    assert.equal((await review('reviewer1', b.id, 'APPROVE', b.version)).status, 201);
    const dup = await review('reviewer1', b.id, 'OBJECT', b.version, '마음이 바뀌었어요');
    assert.equal(dup.status, 409);
    assert.equal(dup.body.code, 'DUPLICATE_REVIEW');
    assert.equal(await count('SELECT COUNT(*) AS n FROM reviews WHERE build_id = ?', [b.id]), 1);
  });

  it('F9 예전 buildVersion 검토 → 409 STALE_VERSION', async () => {
    const b = await published();
    const r = await review('reviewer1', b.id, 'APPROVE', b.version - 1);
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'STALE_VERSION');
    assert.equal(await count('SELECT COUNT(*) AS n FROM reviews'), 0);
  });

  it('F10 실패 주입: 두 번째 승인 때 VERIFY 이력 INSERT 실패 → 500, 리뷰 1행 그대로, 상태 PUBLISHED', async () => {
    const b = await published();
    assert.equal((await review('reviewer1', b.id, 'APPROVE', b.version)).status, 201);
    await t.pool.query(`CREATE TRIGGER fail_verify BEFORE INSERT ON build_history FOR EACH ROW
      BEGIN IF NEW.action = 'VERIFY' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected failure'; END IF; END`);
    try {
      const r = await review('reviewer2', b.id, 'APPROVE', b.version);
      assert.equal(r.status, 500);
      assert.equal(r.body.code, 'INTERNAL_ERROR');
      assert.equal(JSON.stringify(r.body).includes('injected'), false); // 내부 메시지는 숨김
      assert.equal(await count('SELECT COUNT(*) AS n FROM reviews WHERE build_id = ?', [b.id]), 1);
      assert.equal((await getBuild(b.id)).status, 'PUBLISHED');
      assert.deepEqual(await actions(b.id), ['CREATE', 'UPDATE_PARTS', 'PUBLISH', 'REVIEW']);
    } finally {
      await t.pool.query('DROP TRIGGER IF EXISTS fail_verify');
    }
  });

  it('F11 동시성: 같은 리뷰어가 같은 검토를 동시에 2번 → 201 하나 + 409 하나, 리뷰 1행', async () => {
    const b = await published();
    const token = await t.as('reviewer1');
    const send = () => t.api('POST', `/api/builds/${b.id}/reviews`, { token, body: { verdict: 'APPROVE', buildVersion: b.version } });
    const results = await Promise.all([send(), send()]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    assert.equal(await count('SELECT COUNT(*) AS n FROM reviews WHERE build_id = ?', [b.id]), 1);
  });

  it('F12 동시성: 리뷰어 2명이 동시에 마지막 승인 → 최종 VERIFIED, VERIFY 이력 정확히 1행', async () => {
    const b = await published();
    const results = await Promise.all([
      review('reviewer1', b.id, 'APPROVE', b.version),
      review('reviewer2', b.id, 'APPROVE', b.version),
    ]);
    assert.deepEqual(results.map((r) => r.status), [201, 201]);
    assert.equal((await getBuild(b.id)).status, 'VERIFIED');
    assert.equal(await count("SELECT COUNT(*) AS n FROM build_history WHERE build_id = ? AND action = 'VERIFY'", [b.id]), 1);
    assert.equal(await count('SELECT COUNT(*) AS n FROM reviews WHERE build_id = ? AND valid = 1', [b.id]), 2);
  });
});

describe('수정·재인증', () => {
  it('F13 VERIFIED 견적 부품 변경 → DRAFT, version+1, 유효 리뷰 0', async () => {
    const b = await verified();
    const items = swap(await goodItems(), 'PSU', await partId('750W 80+ Gold'));
    const r = await putParts('user1', b.id, items);
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'DRAFT');
    assert.equal(r.body.version, b.version + 1);
    assert.equal(r.body.approvals, 0);
    assert.equal(await count('SELECT COUNT(*) AS n FROM reviews WHERE build_id = ? AND valid = 1', [b.id]), 0);
    assert.equal(await count('SELECT COUNT(*) AS n FROM reviews WHERE build_id = ? AND valid = 0', [b.id]), 2);
    const [h] = (await t.pool.query("SELECT * FROM build_history WHERE build_id = ? AND action = 'REVERT_TO_DRAFT'", [b.id]))[0];
    assert.equal(h.from_status, 'VERIFIED');
    assert.equal(h.to_status, 'DRAFT');
    assert.equal(h.note, '리뷰 2건 무효');
    assert.equal(r.body.reviews.filter((x) => x.valid).length, 0);
  });

  it('F14 수정 후 재공개 → 예전 승인 안 셈, 다시 2명 승인해야 VERIFIED', async () => {
    const b = await verified();
    const edited = await putParts('user1', b.id, swap(await goodItems(), 'PSU', await partId('750W 80+ Gold')));
    const v = edited.body.version;
    assert.equal((await post('user1', `/api/builds/${b.id}/publish`)).body.status, 'PUBLISHED');
    assert.equal((await getBuild(b.id)).approvals, 0);
    const r1 = await review('reviewer1', b.id, 'APPROVE', v); // 같은 리뷰어도 새 version에는 다시 검토 가능
    assert.equal(r1.status, 201);
    assert.equal(r1.body.status, 'PUBLISHED');
    const r2 = await review('reviewer2', b.id, 'APPROVE', v);
    assert.equal(r2.body.status, 'VERIFIED');
    assert.equal(await count('SELECT COUNT(*) AS n FROM reviews WHERE build_id = ?', [b.id]), 4);
  });

  it('F15 실패 주입: VERIFIED 수정 중 REVERT_TO_DRAFT 이력 INSERT 실패 → 전부 원래대로', async () => {
    const b = await verified();
    const before = (await t.pool.query('SELECT part_id FROM build_parts WHERE build_id = ? ORDER BY category', [b.id]))[0];
    await t.pool.query(`CREATE TRIGGER fail_revert BEFORE INSERT ON build_history FOR EACH ROW
      BEGIN IF NEW.action = 'REVERT_TO_DRAFT' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected failure'; END IF; END`);
    try {
      const r = await putParts('user1', b.id, swap(await goodItems(), 'PSU', await partId('750W 80+ Gold')));
      assert.equal(r.status, 500);
      const after = (await t.pool.query('SELECT part_id FROM build_parts WHERE build_id = ? ORDER BY category', [b.id]))[0];
      assert.deepEqual(after, before);
      const [[row]] = await t.pool.query('SELECT status, version FROM builds WHERE id = ?', [b.id]);
      assert.equal(row.status, 'VERIFIED');
      assert.equal(row.version, b.version);
      assert.equal(await count('SELECT COUNT(*) AS n FROM reviews WHERE build_id = ? AND valid = 1', [b.id]), 2);
    } finally {
      await t.pool.query('DROP TRIGGER IF EXISTS fail_revert');
    }
  });
});

describe('관리', () => {
  it('F16 숨김: 사유 없음 400, USER 403, 성공 시 목록에서 사라짐, 이후 변경·재숨김 409', async () => {
    const b = await published();
    assert.equal((await post('admin', `/api/builds/${b.id}/hide`, {})).status, 400);
    assert.equal((await post('admin', `/api/builds/${b.id}/hide`, { reason: '짧음' })).status, 400);
    assert.equal((await post('user1', `/api/builds/${b.id}/hide`, { reason: '광고성 견적입니다' })).status, 403);
    assert.equal((await t.api('POST', `/api/builds/${b.id}/hide`, { body: { reason: '광고성 견적입니다' } })).status, 401);
    assert.equal((await post('admin', '/api/builds/999999/hide', { reason: '광고성 견적입니다' })).status, 404);
    const r = await post('admin', `/api/builds/${b.id}/hide`, { reason: '광고성 견적입니다' });
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'HIDDEN');
    assert.equal(r.body.hiddenReason, '광고성 견적입니다');
    assert.equal((await t.api('GET', '/api/builds')).body.total, 0);
    assert.equal((await putParts('user1', b.id, [])).status, 409);
    assert.equal((await post('user1', `/api/builds/${b.id}/publish`)).status, 409);
    assert.equal((await review('reviewer1', b.id, 'APPROVE', b.version)).status, 409);
    assert.equal((await post('admin', `/api/builds/${b.id}/hide`, { reason: '다시 숨김 시도' })).status, 409);
    const [h] = (await t.pool.query("SELECT * FROM build_history WHERE build_id = ? AND action = 'HIDE'", [b.id]))[0];
    assert.equal(h.from_status, 'PUBLISHED');
    assert.equal(h.note, '광고성 견적입니다');
  });

  it('F17 이력: 작성자·ADMIN 200(id 오름차순, actor 이름), 타인 403, 비로그인 401', async () => {
    const b = await verified();
    const own = await t.api('GET', `/api/builds/${b.id}/history`, { token: await t.as('user1') });
    assert.equal(own.status, 200);
    assert.deepEqual(own.body.map((h) => h.action), ['CREATE', 'UPDATE_PARTS', 'PUBLISH', 'REVIEW', 'REVIEW', 'VERIFY']);
    assert.deepEqual(own.body.map((h) => h.id), [...own.body.map((h) => h.id)].sort((a, c) => a - c));
    assert.equal(own.body[3].actor, 'reviewer1');
    assert.equal((await t.api('GET', `/api/builds/${b.id}/history`, { token: await t.as('admin') })).status, 200);
    assert.equal((await t.api('GET', `/api/builds/${b.id}/history`, { token: await t.as('user2') })).status, 403);
    assert.equal((await t.api('GET', `/api/builds/${b.id}/history`, { token: await t.as('reviewer1') })).status, 403);
    assert.equal((await t.api('GET', `/api/builds/${b.id}/history`)).status, 401);
    assert.equal((await t.api('GET', '/api/builds/999999/history', { token: await t.as('admin') })).status, 404);
  });

  it('F18 리뷰어 해제 직후 같은 토큰으로 검토 → 403', async () => {
    const b = await published();
    const token = await t.as('reviewer1'); // 해제 전에 받은 토큰
    const off = await t.api('PATCH', `/api/users/${await userId('reviewer1')}/role`, { token: await t.as('admin'), body: { role: 'USER' } });
    assert.equal(off.status, 200);
    assert.equal(off.body.role, 'USER');
    const r = await t.api('POST', `/api/builds/${b.id}/reviews`, { token, body: { verdict: 'APPROVE', buildVersion: b.version } });
    assert.equal(r.status, 403);
    assert.equal(await count('SELECT COUNT(*) AS n FROM reviews'), 0);
  });

  it('F19 역할 변경: 대상이 ADMIN이면 409, 잘못된 값 400, 없는 회원 404, USER 403, 목록에 해시 없음', async () => {
    const admin = await t.as('admin');
    const adminId = await userId('admin');
    const toAdmin = await t.api('PATCH', `/api/users/${adminId}/role`, { token: admin, body: { role: 'USER' } });
    assert.equal(toAdmin.status, 409);
    assert.equal((await t.api('PATCH', `/api/users/${await userId('user1')}/role`, { token: admin, body: { role: 'ADMIN' } })).status, 400);
    assert.equal((await t.api('PATCH', '/api/users/999999/role', { token: admin, body: { role: 'REVIEWER' } })).status, 404);
    assert.equal((await t.api('PATCH', `/api/users/${await userId('user2')}/role`, { token: await t.as('user1'), body: { role: 'REVIEWER' } })).status, 403);
    const up = await t.api('PATCH', `/api/users/${await userId('user2')}/role`, { token: admin, body: { role: 'REVIEWER' } });
    assert.equal(up.body.role, 'REVIEWER');
    const list = await t.api('GET', '/api/users', { token: admin });
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 6);
    assert.equal(JSON.stringify(list.body).includes('password'), false);
    assert.equal((await t.api('GET', '/api/users', { token: await t.as('user1') })).status, 403);
  });
});

describe('시드', () => {
  it('S1 시연용 견적 3개: VERIFIED(승인2)·PUBLISHED(승인1)·비호환 DRAFT(C2·C3 실패), 이력 포함', async () => {
    await seedDemoBuilds(t.pool);
    const list = await t.api('GET', '/api/builds');
    assert.equal(list.body.total, 2);
    const byStatus = Object.fromEntries(list.body.items.map((b) => [b.status, b]));
    assert.equal(byStatus.VERIFIED.approvals, 2);
    assert.equal(byStatus.PUBLISHED.approvals, 1);
    for (const id of [byStatus.VERIFIED.id, byStatus.PUBLISHED.id]) assert.equal((await getBuild(id)).compat.ok, true);
    const [[draft]] = await t.pool.query("SELECT id FROM builds WHERE status = 'DRAFT'");
    const d = await getBuild(draft.id, 'user1');
    assert.deepEqual(d.compat.results.filter((x) => x.ok === false).map((x) => x.rule), ['C2', 'C3']);
    assert.deepEqual(await actions(byStatus.VERIFIED.id), ['CREATE', 'UPDATE_PARTS', 'PUBLISH', 'REVIEW', 'REVIEW', 'VERIFY']);
  });
});
