import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import * as repo from './repository.js';
import { createAuth, login, publicUser, signup } from './auth.js';
import { AppError, conflict, notFound } from './errors.js';
import * as builds from './build-service.js';
import {
  checkPatchSpecs, validateCategory, validateHide, validateId, validateItems, validatePartCreate, validatePartPatch,
  validateReview, validateRole,
} from './validate.js';

export function createApp({ pool, secret, config, staticDir }) {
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

  // ---- 호환 검사 (저장 없음, 공개) ----
  app.post('/api/compat/check', async (req, res) => {
    res.json(await builds.checkItems(pool, config, validateItems(req.body)));
  });

  // ---- 견적 ----
  app.get('/api/builds', async (req, res) => {
    res.json(await builds.listPublic(pool, config, req.query));
  });
  app.get('/api/builds/mine', auth.required, async (req, res) => {
    res.json(await builds.listMine(pool, config, req.user));
  });
  app.post('/api/builds', auth.required, async (req, res) => {
    const build = await builds.createBuild(pool, config, req.user, req.body);
    res.status(201).location(`/api/builds/${build.id}`).json(build);
  });
  app.get('/api/builds/:id', auth.optional, async (req, res) => {
    res.json(await builds.getBuildDetail(pool, config, req.user, validateId(req.params.id)));
  });
  app.put('/api/builds/:id/parts', auth.required, async (req, res) => {
    const id = validateId(req.params.id); // 400
    const items = validateItems(req.body); // 400
    res.json(await builds.replaceParts(pool, config, req.user, id, items));
  });
  app.delete('/api/builds/:id', auth.required, async (req, res) => {
    await builds.deleteBuild(pool, req.user, validateId(req.params.id));
    res.status(204).end();
  });

  app.post('/api/builds/:id/publish', auth.required, async (req, res) => {
    res.json(await builds.publish(pool, config, req.user, validateId(req.params.id)));
  });
  // 역할은 매 요청 DB에서 읽으므로 리뷰어 해제가 바로 반영된다 (F18)
  app.post('/api/builds/:id/reviews', auth.required, auth.requireRole('REVIEWER'), async (req, res) => {
    const id = validateId(req.params.id); // 400
    const input = validateReview(req.body); // 400
    res.status(201).json(await builds.review(pool, config, req.user, id, input));
  });
  app.post('/api/builds/:id/hide', auth.required, auth.requireRole('ADMIN'), async (req, res) => {
    const id = validateId(req.params.id); // 400
    const reason = validateHide(req.body); // 400
    res.json(await builds.hide(pool, config, req.user, id, reason));
  });
  app.get('/api/builds/:id/history', auth.required, async (req, res) => {
    res.json(await builds.getHistory(pool, req.user, validateId(req.params.id)));
  });

  // ---- 회원 관리 (ADMIN) ----
  app.get('/api/users', auth.required, auth.requireRole('ADMIN'), async (_req, res) => {
    res.json((await repo.listUsers(pool)).map((u) => ({ id: u.id, username: u.username, role: u.role, createdAt: u.created_at })));
  });
  app.patch('/api/users/:id/role', auth.required, auth.requireRole('ADMIN'), async (req, res) => {
    const id = validateId(req.params.id); // 400
    const role = validateRole(req.body); // 400
    const target = await repo.findUserById(pool, id);
    if (!target) throw notFound('회원을 찾을 수 없습니다'); // 404
    if (target.role === 'ADMIN') throw conflict('CANNOT_CHANGE_ADMIN', '관리자의 역할은 바꿀 수 없습니다'); // 409
    await repo.updateUserRole(pool, id, role);
    res.json(publicUser(await repo.findUserById(pool, id)));
  });

  app.use('/api', (_req, _res, next) => next(notFound('없는 API입니다')));

  // 빌드된 화면(client/dist)을 같은 포트에서 서빙. /api가 아닌 GET은 index.html로 (React Router 새로고침 대응)
  if (staticDir && existsSync(path.join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir));
    app.use((req, res, next) => {
      // 확장자가 있는 경로(없는 정적 파일)는 index.html 대신 404로 둔다
      if (req.method !== 'GET' || req.path.startsWith('/api') || path.extname(req.path)) return next();
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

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
