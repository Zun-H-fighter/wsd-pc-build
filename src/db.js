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

// mysql://user:pw@host:port/db → 풀 옵션
export function optionsFromUrl(url) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 3306),
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: u.pathname.slice(1),
  };
}

export function optionsFromEnv(env = process.env) {
  return {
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
