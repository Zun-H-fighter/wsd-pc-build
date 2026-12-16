import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool, ensureSchema, optionsFromEnv, resolveSeedPassword, seed, seedDemoBuilds } from './db.js';

const env = process.env;
if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET이 필요합니다 (32자 이상)');
  process.exit(1);
}
let seedPassword;
try {
  seedPassword = resolveSeedPassword(env);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

const pool = createPool(optionsFromEnv(env));

// DB가 뜰 때까지 최대 30초 재시도
async function waitForDb() {
  for (let i = 0; i < 30; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (e) {
      if (i === 29) throw e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

await waitForDb();
await ensureSchema(pool);
if (await seed(pool, seedPassword)) {
  await seedDemoBuilds(pool);
  console.log('시드 데이터를 넣었습니다');
}

const staticDir = fileURLToPath(new URL('../client/dist', import.meta.url));
const app = createApp({ pool, secret: env.JWT_SECRET, config: loadConfig(env), staticDir });
const port = Number(env.PORT || 3000);
const host = env.HOST || '127.0.0.1';
app.listen(port, host, () => console.log(`서버 시작: http://${host}:${port}`));
