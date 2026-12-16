import { createContext, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken } from './api.js';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(!getToken()); // 토큰이 있으면 /api/me 확인이 끝날 때까지 대기

  useEffect(() => {
    if (!getToken()) return;
    api('GET', '/api/me').then(setUser).catch(() => setToken(null)).finally(() => setReady(true));
  }, []);

  const value = {
    user,
    ready,
    async login(username, password) {
      const r = await api('POST', '/api/auth/login', { username, password });
      setToken(r.accessToken);
      setUser(r.user);
    },
    logout() {
      setToken(null);
      setUser(null);
    },
  };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
