// SQL만 둔다. 모든 함수의 첫 인자는 conn (pool 또는 트랜잭션 커넥션).

// ---- users ----
export async function insertUser(conn, username, passwordHash) {
  const [r] = await conn.query('INSERT INTO users (username, password_hash) VALUES (?, ?)', [username, passwordHash]);
  return r.insertId;
}

export async function findUserById(conn, id) {
  const [rows] = await conn.query('SELECT * FROM users WHERE id = ?', [id]);
  return rows[0] ?? null;
}

export async function findUserByUsername(conn, username) {
  const [rows] = await conn.query('SELECT * FROM users WHERE username = ?', [username]);
  return rows[0] ?? null;
}

// ---- parts ----
const mapPart = (row) => (row ? { ...row, active: row.active === 1 } : null);

export async function listParts(conn, { category, includeInactive }) {
  const where = [];
  const params = [];
  if (category) { where.push('category = ?'); params.push(category); }
  if (!includeInactive) where.push('active = 1');
  const [rows] = await conn.query(
    `SELECT * FROM parts ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY category, price, id`,
    params,
  );
  return rows.map(mapPart);
}

export async function findPart(conn, id) {
  const [rows] = await conn.query('SELECT * FROM parts WHERE id = ?', [id]);
  return mapPart(rows[0]);
}

const PART_COLUMNS = ['category', 'name', 'brand', 'price', 'socket', 'memory_type', 'memory_slots', 'form_factor', 'length_mm', 'power_w'];
const PATCH_COLUMNS = ['name', 'brand', 'price', 'active', 'socket', 'memory_type', 'memory_slots', 'form_factor', 'length_mm', 'power_w'];

export async function insertPart(conn, part) {
  const cols = PART_COLUMNS.filter((c) => part[c] !== undefined);
  const [r] = await conn.query(
    `INSERT INTO parts (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    cols.map((c) => part[c]),
  );
  return r.insertId;
}

// 컬럼 이름은 위 상수 목록에서만 고른다 (사용자 입력이 SQL에 들어가지 않음)
export async function updatePart(conn, id, fields) {
  const cols = PATCH_COLUMNS.filter((c) => fields[c] !== undefined);
  const values = cols.map((c) => (c === 'active' ? (fields[c] ? 1 : 0) : fields[c]));
  await conn.query(`UPDATE parts SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...values, id]);
}

// ---- builds ----
// 목록·상세 공통 SELECT: 합계 금액과 현재 version의 유효 승인 수를 함께 계산
const BUILD_SELECT = `
  SELECT b.*, u.username AS author,
    (SELECT CAST(COALESCE(SUM(p.price * bp.quantity), 0) AS UNSIGNED)
       FROM build_parts bp JOIN parts p ON p.id = bp.part_id WHERE bp.build_id = b.id) AS total_price,
    (SELECT COUNT(*) FROM reviews r
       WHERE r.build_id = b.id AND r.build_version = b.version AND r.valid = 1 AND r.verdict = 'APPROVE') AS approvals
  FROM builds b JOIN users u ON u.id = b.user_id`;

export async function insertBuild(conn, userId, title) {
  const [r] = await conn.query('INSERT INTO builds (user_id, title) VALUES (?, ?)', [userId, title]);
  return r.insertId;
}

export async function findBuild(conn, id) {
  const [rows] = await conn.query(`${BUILD_SELECT} WHERE b.id = ?`, [id]);
  return rows[0] ?? null;
}

// 상태를 바꾸는 서비스가 트랜잭션 시작하자마자 부른다 (SPEC §7)
export async function lockBuild(conn, id) {
  const [rows] = await conn.query('SELECT * FROM builds WHERE id = ? FOR UPDATE', [id]);
  return rows[0] ?? null;
}

export async function listMyBuilds(conn, userId) {
  const [rows] = await conn.query(`${BUILD_SELECT} WHERE b.user_id = ? ORDER BY b.updated_at DESC, b.id DESC`, [userId]);
  return rows;
}

export async function listPublicBuilds(conn, { status, search, limit, offset }) {
  const where = status ? ['b.status = ?'] : ["b.status IN ('PUBLISHED', 'VERIFIED')"];
  const params = status ? [status] : [];
  if (search) {
    where.push('b.title LIKE ?');
    params.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`); // LIKE 특수문자는 글자 그대로 검색
  }
  const [[{ n }]] = await conn.query(`SELECT COUNT(*) AS n FROM builds b WHERE ${where.join(' AND ')}`, params);
  const [rows] = await conn.query(
    `${BUILD_SELECT} WHERE ${where.join(' AND ')} ORDER BY b.updated_at DESC, b.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  return { rows, total: n };
}

export async function updateBuildAfterPartsChange(conn, id, version, status) {
  await conn.query('UPDATE builds SET version = ?, status = ? WHERE id = ?', [version, status, id]);
}

export async function deleteBuild(conn, id) {
  await conn.query('DELETE FROM builds WHERE id = ?', [id]); // build_parts·build_history는 CASCADE
}

// ---- build_parts ----
export async function listBuildItems(conn, buildId) {
  const [rows] = await conn.query(
    `SELECT bp.quantity, p.* FROM build_parts bp JOIN parts p ON p.id = bp.part_id
     WHERE bp.build_id = ? ORDER BY bp.category`,
    [buildId],
  );
  return rows.map((r) => ({ category: r.category, quantity: r.quantity, part: mapPart(r) }));
}

export async function replaceBuildParts(conn, buildId, items) {
  await conn.query('DELETE FROM build_parts WHERE build_id = ?', [buildId]);
  for (const it of items) {
    await conn.query('INSERT INTO build_parts (build_id, category, part_id, quantity) VALUES (?, ?, ?, ?)',
      [buildId, it.category, it.partId, it.quantity]);
  }
}

export async function findPartsByIds(conn, ids) {
  if (ids.length === 0) return new Map();
  const [rows] = await conn.query('SELECT * FROM parts WHERE id IN (?)', [ids]);
  return new Map(rows.map((r) => [r.id, mapPart(r)]));
}

// ---- reviews ----
export async function listReviews(conn, buildId) {
  const [rows] = await conn.query(
    `SELECT r.*, u.username AS reviewer FROM reviews r JOIN users u ON u.id = r.reviewer_id
     WHERE r.build_id = ? ORDER BY r.id`,
    [buildId],
  );
  return rows;
}

export async function countReviews(conn, buildId) {
  const [[{ n }]] = await conn.query('SELECT COUNT(*) AS n FROM reviews WHERE build_id = ?', [buildId]);
  return n;
}

// 유효했던 리뷰만 무효 처리하고 그 건수를 돌려준다
export async function invalidateReviews(conn, buildId) {
  const [r] = await conn.query('UPDATE reviews SET valid = 0 WHERE build_id = ? AND valid = 1', [buildId]);
  return r.affectedRows;
}

// ---- build_history (INSERT 전용, BR-15) ----
export async function insertHistory(conn, h) {
  await conn.query(
    `INSERT INTO build_history (build_id, actor_id, action, from_status, to_status, version, note)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [h.buildId, h.actorId, h.action, h.from ?? null, h.to, h.version, h.note ?? null],
  );
}

export async function updateBuildStatus(conn, id, status) {
  await conn.query('UPDATE builds SET status = ? WHERE id = ?', [status, id]);
}

export async function hideBuild(conn, id, reason) {
  await conn.query("UPDATE builds SET status = 'HIDDEN', hidden_reason = ? WHERE id = ?", [reason, id]);
}

export async function insertReview(conn, r) {
  await conn.query(
    'INSERT INTO reviews (build_id, reviewer_id, build_version, verdict, comment) VALUES (?, ?, ?, ?, ?)',
    [r.buildId, r.reviewerId, r.buildVersion, r.verdict, r.comment],
  );
}

// BR-09 집계: 현재 version의 유효 리뷰만
export async function tallyReviews(conn, buildId, version) {
  const [[row]] = await conn.query(
    `SELECT COALESCE(SUM(verdict = 'APPROVE'), 0) AS approvals, COALESCE(SUM(verdict = 'OBJECT'), 0) AS objections
     FROM reviews WHERE build_id = ? AND build_version = ? AND valid = 1`,
    [buildId, version],
  );
  return { approvals: Number(row.approvals), objections: Number(row.objections) };
}

export async function listHistory(conn, buildId) {
  const [rows] = await conn.query(
    `SELECT h.*, u.username AS actor FROM build_history h JOIN users u ON u.id = h.actor_id
     WHERE h.build_id = ? ORDER BY h.id`,
    [buildId],
  );
  return rows;
}

// ---- users (관리) ----
export async function listUsers(conn) {
  const [rows] = await conn.query('SELECT id, username, role, created_at FROM users ORDER BY id');
  return rows;
}

export async function updateUserRole(conn, id, role) {
  await conn.query('UPDATE users SET role = ? WHERE id = ?', [role, id]);
}
