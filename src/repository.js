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
