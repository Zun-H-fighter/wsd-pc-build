import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import * as repo from './repository.js';
import { conflict, forbidden, unauthorized } from './errors.js';
import { validateLogin, validateSignup } from './validate.js';

// 없는 아이디도 같은 시간이 걸리게 하려는 더미 해시
const DUMMY_HASH = bcrypt.hashSync('dummy-password', 10);

export const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role, createdAt: u.created_at });

export async function signup(pool, body) {
  const { username, password } = validateSignup(body); // 400
  const hash = await bcrypt.hash(password, 10);
  try {
    const id = await repo.insertUser(pool, username, hash);
    return publicUser(await repo.findUserById(pool, id));
  } catch (e) {
    if (e.errno === 1062) throw conflict('DUPLICATE_USERNAME', '이미 사용 중인 아이디입니다'); // 409
    throw e;
  }
}

export async function login(pool, secret, body) {
  const { username, password } = validateLogin(body);
  const user = await repo.findUserByUsername(pool, username);
  const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) throw unauthorized('아이디 또는 비밀번호가 올바르지 않습니다', 'INVALID_CREDENTIALS');
  const accessToken = jwt.sign({ sub: String(user.id) }, secret, { algorithm: 'HS256', expiresIn: '2h' });
  return { accessToken, user: publicUser(user) };
}

export function createAuth({ pool, secret }) {
  async function userFromHeader(req) {
    const header = req.headers.authorization;
    if (!header) return null;
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) throw unauthorized('인증 형식이 올바르지 않습니다');
    let payload;
    try {
      payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
    } catch {
      throw unauthorized('토큰이 올바르지 않거나 만료되었습니다');
    }
    // 권한은 매 요청마다 DB의 role로 판정 (토큰 클레임 아님)
    const user = await repo.findUserById(pool, Number(payload.sub));
    if (!user) throw unauthorized('존재하지 않는 사용자입니다');
    return user;
  }

  return {
    // 로그인 필수
    required: async (req, _res, next) => {
      const user = await userFromHeader(req);
      if (!user) throw unauthorized();
      req.user = user;
      next();
    },
    // 로그인하면 req.user, 아니면 null
    optional: async (req, _res, next) => {
      req.user = await userFromHeader(req);
      next();
    },
    requireRole: (...roles) => (req, _res, next) => {
      if (!roles.includes(req.user.role)) throw forbidden('이 작업을 할 권한이 없습니다');
      next();
    },
  };
}
