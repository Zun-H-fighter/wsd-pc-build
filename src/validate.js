// 요청 모양 검사. 여기서는 400만 던진다 (BR-16).
import { badRequest } from './errors.js';

export const CATEGORIES = ['CPU', 'MB', 'RAM', 'GPU', 'PSU', 'CASE'];

// 종류별 스펙 항목 (SPEC §4 parts 컬럼 주석)
export const SPEC_FIELDS = {
  CPU: ['socket', 'power_w'],
  MB: ['socket', 'memory_type', 'memory_slots', 'form_factor'],
  RAM: ['memory_type'],
  GPU: ['length_mm', 'power_w'],
  PSU: ['power_w'],
  CASE: ['form_factor', 'length_mm'],
};
const ALL_SPEC_FIELDS = [...new Set(Object.values(SPEC_FIELDS).flat())];

function requireObject(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('요청 본문은 JSON 객체여야 합니다');
  }
  return body;
}

function text(value, field, min, max) {
  if (typeof value !== 'string') throw badRequest(`${field}은(는) 문자열이어야 합니다`, { field });
  const v = value.trim();
  if (v.length < min || v.length > max) throw badRequest(`${field}은(는) ${min}~${max}자여야 합니다`, { field });
  return v;
}

function int(value, field, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw badRequest(`${field}은(는) ${min}~${max} 사이 정수여야 합니다`, { field });
  }
  return value;
}

function oneOf(value, field, allowed) {
  if (!allowed.includes(value)) throw badRequest(`${field}은(는) ${allowed.join('/')} 중 하나여야 합니다`, { field });
  return value;
}

// 항목 하나의 값 검사. 정규화된 값을 돌려준다.
function checkField(field, value) {
  switch (field) {
    case 'name': return text(value, 'name', 1, 80);
    case 'brand': return text(value, 'brand', 1, 40);
    case 'price': return int(value, 'price', 0, 100_000_000);
    case 'active':
      if (typeof value !== 'boolean') throw badRequest('active는 true/false여야 합니다', { field });
      return value;
    case 'socket': return text(value, 'socket', 1, 20);
    case 'memory_type': return oneOf(value, 'memory_type', ['DDR4', 'DDR5']);
    case 'memory_slots': return int(value, 'memory_slots', 1, 8);
    case 'form_factor': return oneOf(value, 'form_factor', ['ITX', 'mATX', 'ATX']);
    case 'length_mm': return int(value, 'length_mm', 1, 1000);
    case 'power_w': return int(value, 'power_w', 1, 5000);
    default: throw badRequest(`알 수 없는 항목: ${field}`, { field });
  }
}

export function validateCategory(value) {
  return oneOf(value, 'category', CATEGORIES);
}

export function validateSignup(body) {
  requireObject(body);
  // BR-01 가입 역할은 항상 USER. role 등 다른 항목이 오면 거절
  for (const key of Object.keys(body)) {
    if (key !== 'username' && key !== 'password') throw badRequest(`허용되지 않는 항목: ${key}`, { field: key });
  }
  if (typeof body.username !== 'string' || !/^[a-z0-9_]{4,20}$/.test(body.username)) {
    throw badRequest('아이디는 영소문자·숫자·_ 4~20자여야 합니다', { field: 'username' });
  }
  if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 64) {
    throw badRequest('비밀번호는 8~64자여야 합니다', { field: 'password' });
  }
  return { username: body.username, password: body.password };
}

export function validateLogin(body) {
  requireObject(body);
  if (typeof body.username !== 'string' || typeof body.password !== 'string' || !body.username || !body.password) {
    throw badRequest('아이디와 비밀번호를 입력하세요');
  }
  return { username: body.username, password: body.password };
}

export function validatePartCreate(body) {
  requireObject(body);
  const category = validateCategory(body.category);
  const allowed = ['category', 'name', 'brand', 'price', ...SPEC_FIELDS[category]];
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) throw badRequest(`${category}에는 없는 항목: ${key}`, { field: key });
  }
  const part = { category };
  for (const field of allowed.slice(1)) {
    if (body[field] === undefined) throw badRequest(`${field}은(는) 필수입니다`, { field });
    part[field] = checkField(field, body[field]);
  }
  return part;
}

// 1단계: 종류를 몰라도 되는 검사. 2단계(checkPatchSpecs)는 부품을 읽은 뒤 호출한다.
export function validatePartPatch(body) {
  requireObject(body);
  if ('category' in body) throw badRequest('category는 바꿀 수 없습니다', { field: 'category' }, 'CATEGORY_IMMUTABLE');
  const keys = Object.keys(body);
  if (keys.length === 0) throw badRequest('수정할 항목이 없습니다');
  const fields = {};
  for (const key of keys) {
    if (!['name', 'brand', 'price', 'active', ...ALL_SPEC_FIELDS].includes(key)) {
      throw badRequest(`알 수 없는 항목: ${key}`, { field: key });
    }
    fields[key] = checkField(key, body[key]);
  }
  return fields;
}

export function checkPatchSpecs(category, fields) {
  for (const key of Object.keys(fields)) {
    if (ALL_SPEC_FIELDS.includes(key) && !SPEC_FIELDS[category].includes(key)) {
      throw badRequest(`${category}에는 없는 항목: ${key}`, { field: key });
    }
  }
}

export function validateId(value) {
  const n = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(n) || n < 1) throw badRequest('id가 올바르지 않습니다');
  return n;
}

export function validateTitle(body) {
  requireObject(body);
  return text(body.title, 'title', 1, 60); // trim 후 1~60자
}

// 견적/호환 검사 공통 항목 목록의 "모양" 검사. 부품이 실제로 있는지는 서비스에서 DB로 확인한다.
export function validateItems(body) {
  requireObject(body);
  if (!Array.isArray(body.items) || body.items.length > CATEGORIES.length) {
    throw badRequest('items는 0~6개의 배열이어야 합니다', { field: 'items' });
  }
  const seen = new Set();
  return body.items.map((raw) => {
    requireObject(raw);
    for (const key of Object.keys(raw)) {
      if (!['category', 'partId', 'quantity'].includes(key)) throw badRequest(`허용되지 않는 항목: ${key}`, { field: key });
    }
    const category = validateCategory(raw.category);
    const partId = int(raw.partId, 'partId', 1, 2_147_483_647);
    const quantity = raw.quantity === undefined ? 1 : int(raw.quantity, 'quantity', 1, 8);
    // BR-02 종류당 1개, 수량은 RAM만 1~8 (나머지는 반드시 1)
    if (seen.has(category)) throw badRequest(`${category}가 중복되었습니다`, { field: 'items' }, 'DUPLICATE_CATEGORY');
    seen.add(category);
    if (category !== 'RAM' && quantity !== 1) throw badRequest(`${category}의 수량은 1이어야 합니다`, { field: 'quantity' });
    return { category, partId, quantity };
  });
}

// GET /api/builds?status=&search=&page=
export function validateListQuery(query) {
  const out = { status: undefined, search: undefined, page: 1 };
  if (query.status !== undefined) out.status = oneOf(query.status, 'status', ['PUBLISHED', 'VERIFIED']);
  if (query.search !== undefined) {
    if (typeof query.search !== 'string' || query.search.length > 50) throw badRequest('search는 50자 이하 문자열이어야 합니다', { field: 'search' });
    out.search = query.search.trim() || undefined;
  }
  if (query.page !== undefined) {
    if (typeof query.page !== 'string' || !/^\d+$/.test(query.page) || Number(query.page) < 1 || Number(query.page) > 1_000_000) {
      throw badRequest('page는 1 이상의 정수여야 합니다', { field: 'page' });
    }
    out.page = Number(query.page);
  }
  return out;
}

// POST /api/builds/:id/reviews
export function validateReview(body) {
  requireObject(body);
  const verdict = oneOf(body.verdict, 'verdict', ['APPROVE', 'OBJECT']);
  const comment = body.comment === undefined ? '' : text(body.comment, 'comment', 0, 300);
  // 이의(OBJECT)는 사유 5자 이상 필수
  if (verdict === 'OBJECT' && comment.length < 5) throw badRequest('이의 사유는 5자 이상이어야 합니다', { field: 'comment' });
  const buildVersion = int(body.buildVersion, 'buildVersion', 1, 2_147_483_647);
  return { verdict, comment, buildVersion };
}

// POST /api/builds/:id/hide
export function validateHide(body) {
  requireObject(body);
  return text(body.reason, 'reason', 5, 200); // BR-14
}

// PATCH /api/users/:id/role — USER↔REVIEWER만
export function validateRole(body) {
  requireObject(body);
  return oneOf(body.role, 'role', ['USER', 'REVIEWER']);
}
