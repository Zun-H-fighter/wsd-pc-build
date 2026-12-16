import express from 'express';
import * as repo from './repository.js';
import { createAuth, login, publicUser, signup } from './auth.js';
import { AppError, forbidden, notFound } from './errors.js';
import { checkPatchSpecs, validateCategory, validateId, validatePartCreate, validatePartPatch } from './validate.js';

export function createApp({ pool, secret, config }) {
  const app = express();
  const auth = createAuth({ pool, secret });
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // 모든 /api 응답은 캐시하지 않는다
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', db: 'ok' });
    } catch {
      res.status(503).json({ status: 'error', db: 'down' });
    }
  });

  // ---- 인증 ----
  app.post('/api/auth/signup', async (req, res) => {
    res.status(201).json(await signup(pool, req.body));
  });
  app.post('/api/auth/login', async (req, res) => {
    res.json(await login(pool, secret, req.body));
  });
  app.get('/api/me', auth.required, (req, res) => {
    res.json(publicUser(req.user));
  });

  // ---- 부품 ----
  app.get('/api/parts', auth.optional, async (req, res) => {
    const category = req.query.category === undefined ? undefined : validateCategory(req.query.category);
    // all=1은 ADMIN만 효과가 있다. 다른 사람은 무시하고 활성 부품만 본다.
    const includeInactive = req.query.all === '1' && req.user?.role === 'ADMIN';
    res.json(await repo.listParts(pool, { category, includeInactive }));
  });

  app.post('/api/parts', auth.required, auth.requireRole('ADMIN'), async (req, res) => {
    const part = validatePartCreate(req.body); // 400
    const id = await repo.insertPart(pool, part);
    res.status(201).json(await repo.findPart(pool, id));
  });

  app.patch('/api/parts/:id', auth.required, auth.requireRole('ADMIN'), async (req, res) => {
    const id = validateId(req.params.id); // 400
    const fields = validatePartPatch(req.body); // 400
    const part = await repo.findPart(pool, id);
    if (!part) throw notFound('부품을 찾을 수 없습니다'); // 404
    checkPatchSpecs(part.category, fields); // 400 (종류를 알아야 검사 가능)
    await repo.updatePart(pool, id, fields);
    res.json(await repo.findPart(pool, id));
  });

  app.use('/api', (_req, _res, next) => next(notFound('없는 API입니다')));

  // 공통 에러 핸들러
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ code: 'BAD_REQUEST', message: 'JSON 형식이 올바르지 않습니다' });
    }
    if (err.type === 'entity.too.large') {
      return res.status(400).json({ code: 'BAD_REQUEST', message: '요청이 너무 큽니다' });
    }
    if (err instanceof AppError) {
      if (err.status === 401) res.set('WWW-Authenticate', 'Bearer');
      const body = { code: err.code, message: err.message };
      if (err.details !== undefined) body.details = err.details;
      return res.status(err.status).json(body);
    }
    console.error(`[500] ${req.method} ${req.path}`, err); // 내부 메시지는 응답에 싣지 않는다
    res.status(500).json({ code: 'INTERNAL_ERROR', message: '서버 내부 오류입니다' });
  });

  return app;
}
