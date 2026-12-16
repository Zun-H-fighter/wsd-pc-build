// 견적 업무 규칙. 상태를 바꾸는 함수는 withTx 안에서 견적 행을 먼저 잠그고(SPEC §7),
// 잠근 값으로 404 → 403 → 409 → 400(DB 확인이 필요한 항목) 순서로 판정한다 (BR-16).
import { checkCompatibility } from './compat.js';
import { withTx } from './db.js';
import { badRequest, conflict, forbidden, notFound, unauthorized } from './errors.js';
import * as repo from './repository.js';
import { validateListQuery, validateTitle } from './validate.js';

const summary = (row, config) => ({
  id: row.id,
  userId: row.user_id,
  author: row.author,
  title: row.title,
  status: row.status,
  version: row.version,
  hiddenReason: row.hidden_reason,
  totalPrice: Number(row.total_price),
  approvals: Number(row.approvals),
  requiredApprovals: config.REQUIRED_APPROVALS,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

// 상세 응답 (SPEC §8.1): 부품 + 호환 결과 8개 + 리뷰
async function detail(conn, config, id) {
  const row = await repo.findBuild(conn, id);
  const items = await repo.listBuildItems(conn, id);
  const itemMap = Object.fromEntries(items.map((i) => [i.category, { part: i.part, quantity: i.quantity }]));
  const reviews = await repo.listReviews(conn, id);
  return {
    ...summary(row, config),
    items,
    compat: checkCompatibility(itemMap, config),
    reviews: reviews.map((r) => ({
      id: r.id, reviewerId: r.reviewer_id, reviewer: r.reviewer, buildVersion: r.build_version,
      verdict: r.verdict, comment: r.comment, valid: r.valid === 1, createdAt: r.created_at,
    })),
  };
}

export async function createBuild(pool, config, user, body) {
  const title = validateTitle(body); // 400
  const id = await withTx(pool, async (conn) => {
    const newId = await repo.insertBuild(conn, user.id, title);
    await repo.insertHistory(conn, { buildId: newId, actorId: user.id, action: 'CREATE', from: null, to: 'DRAFT', version: 1 });
    return newId;
  });
  return detail(pool, config, id);
}

export async function listPublic(pool, config, query) {
  const q = validateListQuery(query); // 400
  const { rows, total } = await repo.listPublicBuilds(pool, {
    status: q.status, search: q.search, limit: config.PAGE_SIZE, offset: (q.page - 1) * config.PAGE_SIZE,
  });
  return { items: rows.map((r) => summary(r, config)), page: q.page, pageSize: config.PAGE_SIZE, total };
}

export async function listMine(pool, config, user) {
  return (await repo.listMyBuilds(pool, user.id)).map((r) => summary(r, config));
}

export async function getBuildDetail(pool, config, user, id) {
  const build = await repo.findBuild(pool, id);
  if (!build) throw notFound('견적을 찾을 수 없습니다'); // 404
  // 추가 규칙: DRAFT·HIDDEN은 작성자와 ADMIN만 (비로그인 401, 타인 403)
  if (build.status === 'DRAFT' || build.status === 'HIDDEN') {
    if (!user) throw unauthorized();
    if (user.id !== build.user_id && user.role !== 'ADMIN') throw forbidden('작성자만 볼 수 있는 견적입니다');
  }
  return detail(pool, config, id);
}

export async function replaceParts(pool, config, user, id, items) {
  await withTx(pool, async (conn) => {
    const build = await repo.lockBuild(conn, id); // 잠근 뒤에 판정
    if (!build) throw notFound('견적을 찾을 수 없습니다'); // 404
    if (build.user_id !== user.id) throw forbidden('작성자만 부품을 바꿀 수 있습니다'); // 403
    if (build.status === 'HIDDEN') throw conflict('BUILD_HIDDEN', '숨김 처리된 견적은 바꿀 수 없습니다'); // BR-11 409

    // 400 (부품 존재·종류·판매 상태는 DB를 읽어야 알 수 있어 위 판정 뒤에 둔다)
    const parts = await repo.findPartsByIds(conn, items.map((i) => i.partId));
    const current = new Map((await repo.listBuildItems(conn, id)).map((i) => [i.category, i.part.id]));
    for (const it of items) {
      const part = parts.get(it.partId);
      if (!part) throw badRequest(`없는 부품입니다: ${it.partId}`, { field: 'partId' }, 'PART_NOT_FOUND');
      if (part.category !== it.category) throw badRequest(`${it.category} 자리에 ${part.category} 부품은 담을 수 없습니다`, { field: 'category' });
      // BR-03 비활성 부품은 새로 담을 수 없음. 이미 담겨 있던 같은 부품은 유지 가능
      if (!part.active && current.get(it.category) !== part.id) {
        throw badRequest(`판매 중지된 부품입니다: ${part.name}`, { field: 'partId' }, 'PART_INACTIVE');
      }
    }

    const version = build.version + 1; // BR-10 부품 변경은 항상 version +1
    const revert = build.status === 'PUBLISHED' || build.status === 'VERIFIED';
    await repo.replaceBuildParts(conn, id, items);
    await repo.updateBuildAfterPartsChange(conn, id, version, 'DRAFT');
    if (revert) {
      // BR-10 공개·인증 견적이면 DRAFT로 되돌리고 기존 리뷰를 모두 무효화
      const invalidated = await repo.invalidateReviews(conn, id);
      await repo.insertHistory(conn, {
        buildId: id, actorId: user.id, action: 'REVERT_TO_DRAFT', from: build.status, to: 'DRAFT', version, note: `리뷰 ${invalidated}건 무효`,
      });
    } else {
      await repo.insertHistory(conn, { buildId: id, actorId: user.id, action: 'UPDATE_PARTS', from: 'DRAFT', to: 'DRAFT', version });
    }
  });
  return detail(pool, config, id);
}

export async function deleteBuild(pool, user, id) {
  await withTx(pool, async (conn) => {
    const build = await repo.lockBuild(conn, id);
    if (!build) throw notFound('견적을 찾을 수 없습니다'); // 404
    if (build.user_id !== user.id) throw forbidden('작성자만 삭제할 수 있습니다'); // 403
    // BR-12 DRAFT이고 리뷰가 한 건도 없을 때만 삭제
    if (build.status !== 'DRAFT') throw conflict('BUILD_NOT_DELETABLE', 'DRAFT 상태의 견적만 삭제할 수 있습니다'); // 409
    if ((await repo.countReviews(conn, id)) > 0) throw conflict('BUILD_NOT_DELETABLE', '리뷰가 남아 있는 견적은 삭제할 수 없습니다'); // 409
    await repo.deleteBuild(conn, id);
  });
}

// 저장 없는 호환 검사. 비활성 부품도 거절하지 않고 C8 실패로 보여 준다.
export async function checkItems(pool, config, items) {
  const parts = await repo.findPartsByIds(pool, items.map((i) => i.partId));
  const itemMap = {};
  for (const it of items) {
    const part = parts.get(it.partId);
    if (!part) throw badRequest(`없는 부품입니다: ${it.partId}`, { field: 'partId' }, 'PART_NOT_FOUND');
    if (part.category !== it.category) throw badRequest(`${it.category} 자리에 ${part.category} 부품은 담을 수 없습니다`, { field: 'category' });
    itemMap[it.category] = { part, quantity: it.quantity };
  }
  return checkCompatibility(itemMap, config);
}
