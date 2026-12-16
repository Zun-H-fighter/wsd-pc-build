// API 호출은 상대 경로(/api/...)만 쓴다. 토큰은 localStorage (실패해도 동작하게 try/catch).
const KEY = 'accessToken';

export const getToken = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const setToken = (v) => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* 저장 불가 환경 */ } };

export async function api(method, path, body) {
  const token = getToken();
  const res = await fetch(path, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    // 401을 받으면 토큰을 지우고 로그인 화면으로 (로그인 실패 자체는 제외)
    if (res.status === 401 && token && data?.code !== 'INVALID_CREDENTIALS') {
      setToken(null);
      window.location.assign('/login');
    }
    throw Object.assign(new Error(data?.message ?? '요청에 실패했습니다'), { status: res.status, code: data?.code, details: data?.details });
  }
  return data;
}
