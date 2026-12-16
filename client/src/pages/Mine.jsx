import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { ErrorText, StatusBadge, won } from '../components/Common.jsx';

export default function Mine() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [builds, setBuilds] = useState(null);
  const [title, setTitle] = useState('');
  const [error, setError] = useState(null);

  const load = () => api('GET', '/api/builds/mine').then(setBuilds).catch(setError);
  useEffect(() => { if (user) load(); }, [user]);

  if (!user) return <p>로그인이 필요합니다. <Link to="/login">로그인</Link></p>;

  async function create(e) {
    e.preventDefault();
    setError(null);
    try {
      const b = await api('POST', '/api/builds', { title });
      navigate(`/builds/${b.id}/edit`);
    } catch (err) { setError(err); }
  }
  async function remove(id) {
    setError(null);
    try { await api('DELETE', `/api/builds/${id}`); await load(); } catch (err) { setError(err); }
  }

  return (
    <>
      <h2>내 견적</h2>
      <form className="row" onSubmit={create}>
        <input value={title} maxLength={60} placeholder="새 견적 제목" onChange={(e) => setTitle(e.target.value)} />
        <button className="primary">새 견적 만들기</button>
      </form>
      <ErrorText error={error} />
      <ul className="list">
        {builds?.map((b) => (
          <li className="card" key={b.id}>
            <Link to={`/builds/${b.id}`}><b>{b.title}</b></Link> <StatusBadge status={b.status} />
            <span className="muted"> v{b.version} · {won(b.totalPrice)}</span>
            <div className="row">
              {b.status !== 'HIDDEN' && <Link to={`/builds/${b.id}/edit`}>편집</Link>}
              {b.status === 'DRAFT' && <button className="danger" onClick={() => remove(b.id)}>삭제</button>}
            </div>
          </li>
        ))}
      </ul>
      {builds?.length === 0 && <p className="muted">아직 견적이 없습니다.</p>}
    </>
  );
}
