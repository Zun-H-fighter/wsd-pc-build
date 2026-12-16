// DROP → 스키마 → 시드. `npm run db:reset -- --yes`
import readline from 'node:readline/promises';
import { createPool, dropAll, ensureSchema, optionsFromEnv, resolveSeedPassword, seed, seedDemoBuilds } from '../src/db.js';

if (!process.argv.includes('--yes')) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${process.env.DB_NAME} DB의 모든 데이터를 지웁니다. 계속할까요? (yes) `);
  rl.close();
  if (answer !== 'yes') {
    console.log('취소했습니다');
    process.exit(0);
  }
}

const pool = createPool(optionsFromEnv());
await dropAll(pool);
await ensureSchema(pool);
await seed(pool, resolveSeedPassword());
await seedDemoBuilds(pool);
console.log('DB를 초기화하고 시드를 넣었습니다');
await pool.end();
