import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { ErrorText } from '../components/Common.jsx';

export default function AdminUsers() {
  const { user } = useAuth();
  const [users, setUsers] = useState([]);
  const [error, setError] = useState(null);

  const load = () => api('GET', '/api/users').then(setUsers).catch(setError);
  useEffect(() => { if (user?.role === 'ADMIN') load(); }, [user]);

  if (user?.role !== 'ADMIN') return <p className="error">관리자만 볼 수 있습니다.</p>;

  async function setRole(u, role) {
    setError(null);
    try { await api('PATCH', `/api/users/${u.id}/role`, { role }); await load(); } catch (err) { setError(err); }
  }

  return (
    <>
      <h2>회원 관리</h2>
      <ErrorText error={error} />
      <table>
        <thead><tr><th>#</th><th>아이디</th><th>역할</th><th>가입(UTC)</th><th></th></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>{u.id}</td><td>{u.username}</td><td>{u.role}</td><td>{u.createdAt}</td>
              <td>
                {u.role === 'USER' && <button onClick={() => setRole(u, 'REVIEWER')}>리뷰어 지정</button>}
                {u.role === 'REVIEWER' && <button onClick={() => setRole(u, 'USER')}>리뷰어 해제</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
