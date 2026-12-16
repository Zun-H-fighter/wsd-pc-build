import { readFile } from 'node:fs/promises';
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { SEED_PARTS } from './seed-parts.js';

// 개발용 기본 시드 비밀번호. 운영(NODE_ENV=production)에서는 SEED_PASSWORD가 없으면 서버가 시작하지 않는다.
const DEV_SEED_PASSWORD = 'dev-seed-pw-1234';

const TABLES = ['build_history', 'reviews', 'build_parts', 'builds', 'parts', 'users'];

const POOL_DEFAULTS = { charset: 'utf8mb4', timezone: 'Z', dateStrings: true, connectionLimit: 10, namedPlaceholders: false };

export function createPool(options) {
  return mysql.createPool({ ...POOL_DEFAULTS, ...options });
}

// caching_sha2_password 첫 인증은 TLS 없이 RSA 공개키를 받아야 한다. mysql2는 기본 차단.
// 같은 컴퓨터(loopback)이거나 compose 내부망(DB_ALLOW_PUBLIC_KEY_RETRIEVAL=1)일 때만 허용한다.
const isLoopback = (host) => ['127.0.0.1', 'localhost', '::1'].includes(host);

// mysql://user:pw@host:port/db → 풀 옵션
export function optionsFromUrl(url) {
  const u = new URL(url);
  return {
    allowPublicKeyRetrieval: isLoopback(u.hostname),
    host: u.hostname,
    port: Number(u.port || 3306),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.slice(1),
  };
}

export function optionsFromEnv(env = process.env) {
  return {
    allowPublicKeyRetrieval: env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === '1' || isLoopback(env.DB_HOST),
    host: env.DB_HOST,
    port: Number(env.DB_PORT || 3306),
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
  };
}

export async function ensureSchema(pool) {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  for (const chunk of sql.split(';')) {
    // 주석만 남은 조각은 건너뛴다
    const body = chunk.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').trim();
    if (body) await pool.query(body);
  }
}

export async function dropAll(pool) {
  const conn = await pool.getConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const t of TABLES) await conn.query(`DROP TABLE IF EXISTS ${t}`); // 테이블 이름은 위 상수만 사용
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    conn.release();
  }
}

export async function truncateAll(pool) {
  const conn = await pool.getConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const t of TABLES) await conn.query(`TRUNCATE TABLE ${t}`);
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    conn.release();
  }
}

// 운영에서 SEED_PASSWORD가 비어 있으면 에러. 개발은 기본값.
export function resolveSeedPassword(env = process.env) {
  if (env.SEED_PASSWORD) return env.SEED_PASSWORD;
  if (env.NODE_ENV === 'production') throw new Error('운영 모드에서는 SEED_PASSWORD가 필요합니다');
  return DEV_SEED_PASSWORD;
}

const SEED_USERS = [
  ['admin', 'ADMIN'],
  ['reviewer1', 'REVIEWER'],
  ['reviewer2', 'REVIEWER'],
  ['reviewer3', 'REVIEWER'],
  ['user1', 'USER'],
  ['user2', 'USER'],
];

// users가 비어 있을 때만 실행. 같은 비밀번호이므로 해시는 한 번만 만든다.
export async function seed(pool, seedPassword) {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM users');
  if (n > 0) return false;
  const hash = await bcrypt.hash(seedPassword, 10);
  for (const [username, role] of SEED_USERS) {
    await pool.query('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)', [username, hash, role]);
  }
  for (const p of SEED_PARTS) {
    await pool.query(
      `INSERT INTO parts (category, name, brand, price, active, socket, memory_type, memory_slots, form_factor, length_mm, power_w)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [p.category, p.name, p.brand, p.price, p.active ?? 1, p.socket ?? null, p.memory_type ?? null,
        p.memory_slots ?? null, p.form_factor ?? null, p.length_mm ?? null, p.power_w ?? null],
    );
  }
  return true;
}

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

// 시연용 견적 3개 (SPEC §9). 시드도 이력 행을 남긴다. seed()가 true를 돌려줬을 때만 호출한다.
// parts = [종류, 부품 이름, 수량]
const DEMO_BUILDS = [
  { // ① 인증 견적: reviewer1·2 승인
    owner: 'user1', title: '가성비 게이밍 PC', status: 'VERIFIED', approvers: ['reviewer1', 'reviewer2'],
    parts: [['CPU', 'Ryzen 5 7600', 1], ['MB', 'PRIME B650M-A', 1], ['RAM', 'DDR5 5600 16GB', 2],
      ['GPU', 'RTX 4060 Ventus 2X', 1], ['PSU', '600W 80+ Bronze', 1], ['CASE', 'M2 mATX', 1]],
  },
  { // ② 공개 견적: 승인 1건
    owner: 'user2', title: '사무·입문용 인텔 PC', status: 'PUBLISHED', approvers: ['reviewer1'],
    parts: [['CPU', 'Core i5-13400F', 1], ['MB', 'PRO B760M-P DDR4', 1], ['RAM', 'DDR4 3200 16GB', 2],
      ['GPU', 'RTX 3060 12GB', 1], ['PSU', '600W 80+ Bronze', 1], ['CASE', 'DLM21 MESH', 1]],
  },
  { // ③ 비호환 DRAFT: C2(소켓)·C3(메모리 종류) 실패
    owner: 'user1', title: '비호환 예시 (소켓·메모리 불일치)', status: 'DRAFT', approvers: [],
    parts: [['CPU', 'Ryzen 5 7600', 1], ['MB', 'PRO B760M-P DDR4', 1], ['RAM', 'DDR5 5600 16GB', 2],
      ['GPU', 'RTX 4060 Ventus 2X', 1], ['PSU', '600W 80+ Bronze', 1], ['CASE', 'M2 mATX', 1]],
  },
];

export async function seedDemoBuilds(pool) {
  const idOf = async (sql, name) => (await pool.query(sql, [name]))[0][0].id;
  const history = (buildId, actorId, action, from, to, version, note = null) => pool.query(
    'INSERT INTO build_history (build_id, actor_id, action, from_status, to_status, version, note) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [buildId, actorId, action, from, to, version, note],
  );
  for (const d of DEMO_BUILDS) {
    const ownerId = await idOf('SELECT id FROM users WHERE username = ?', d.owner);
    // 작성(v1) → 부품 담기(v2) → 공개 → 검토 → 인증 순서를 이력과 같게 만든다
    const [r] = await pool.query('INSERT INTO builds (user_id, title, status, version) VALUES (?, ?, ?, 2)', [ownerId, d.title, d.status]);
    const buildId = r.insertId;
    for (const [category, name, quantity] of d.parts) {
      const partId = await idOf('SELECT id FROM parts WHERE name = ?', name);
      await pool.query('INSERT INTO build_parts (build_id, category, part_id, quantity) VALUES (?, ?, ?, ?)', [buildId, category, partId, quantity]);
    }
    await history(buildId, ownerId, 'CREATE', null, 'DRAFT', 1);
    await history(buildId, ownerId, 'UPDATE_PARTS', 'DRAFT', 'DRAFT', 2);
    if (d.status === 'DRAFT') continue;
    await history(buildId, ownerId, 'PUBLISH', 'DRAFT', 'PUBLISHED', 2);
    for (const name of d.approvers) {
      const reviewerId = await idOf('SELECT id FROM users WHERE username = ?', name);
      await pool.query("INSERT INTO reviews (build_id, reviewer_id, build_version, verdict) VALUES (?, ?, 2, 'APPROVE')", [buildId, reviewerId]);
      await history(buildId, reviewerId, 'REVIEW', 'PUBLISHED', 'PUBLISHED', 2, 'APPROVE');
    }
    if (d.status === 'VERIFIED') {
      const lastReviewer = await idOf('SELECT id FROM users WHERE username = ?', d.approvers.at(-1));
      await history(buildId, lastReviewer, 'VERIFY', 'PUBLISHED', 'VERIFIED', 2);
    }
  }
}
