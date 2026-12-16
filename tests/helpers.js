// 통합 테스트 도우미: 테스트 DB 준비, 임의 포트 서버, 역할별 요청.
import mysql from 'mysql2/promise';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createPool, ensureSchema, optionsFromUrl, seed, truncateAll } from '../src/db.js';

export const SEED_PASSWORD = 'test-seed-password';
export const SECRET = 'test-secret-test-secret-test-secret-1234';

export async function startTestServer() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL이 필요합니다 (예: mysql://root:비밀번호@127.0.0.1:3307/pcbuild_test)');
  const opts = optionsFromUrl(url);

  // 테스트 DB가 없으면 root로 만든다
  const admin = await mysql.createConnection({
    host: opts.host, port: opts.port, user: opts.user, password: opts.password, allowPublicKeyRetrieval: opts.allowPublicKeyRetrieval,
  });
  await admin.query(`CREATE DATABASE IF NOT EXISTS \`${opts.database}\` DEFAULT CHARSET utf8mb4`);
  await admin.end();

  const pool = createPool(opts);
  await ensureSchema(pool);
  const app = createApp({ pool, secret: SECRET, config: loadConfig({}) });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const tokens = {};

  async function api(method, path, { token, body, headers } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  }

  // 각 테스트 시작 시 호출: TRUNCATE + 시드
  async function reset() {
    await pool.query('DROP TRIGGER IF EXISTS fail_verify');
    await pool.query('DROP TRIGGER IF EXISTS fail_revert');
    await truncateAll(pool);
    await seed(pool, SEED_PASSWORD);
    for (const k of Object.keys(tokens)) delete tokens[k];
  }

  // 역할별 토큰 (같은 테스트 안에서는 캐시)
  async function as(username) {
    if (!tokens[username]) {
      const r = await api('POST', '/api/auth/login', { body: { username, password: SEED_PASSWORD } });
      tokens[username] = r.body.accessToken;
    }
    return tokens[username];
  }

  async function close() {
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }

  return { api, as, reset, close, pool };
}
