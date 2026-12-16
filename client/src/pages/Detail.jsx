import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { CATEGORY_LABEL, CompatPanel, ErrorText, StatusBadge, won } from '../components/Common.jsx';

export default function Detail() {
  const { id } = useParams();
  const { user } = useAuth();
  const [build, setBuild] = useState(null);
  const [history, setHistory] = useState(null);
  const [error, setError] = useState(null);
  const [failedRules, setFailedRules] = useState(null); // 공개가 422로 막혔을 때의 8개 결과
  const [verdict, setVerdict] = useState('APPROVE');
  const [comment, setComment] = useState('');
  const [reason, setReason] = useState('');

  async function load() {
    try {
      const b = await api('GET', `/api/builds/${id}`);
      setBuild(b);
      setError(null);
      const canSeeHistory = user && (user.id === b.userId || user.role === 'ADMIN');
      setHistory(canSeeHistory ? await api('GET', `/api/builds/${id}/history`) : null);
    } catch (err) { setError(err); }
  }
  useEffect(() => { load(); }, [id, user]);

  // 서버가 거절하면 메시지를 보여 주고 최신 상태를 다시 불러온다
  async function act(fn) {
    setError(null);
    setFailedRules(null);
    try { await fn(); } catch (err) {
      setError(err);
      if (err.status === 422 && Array.isArray(err.details)) setFailedRules(err.details);
    }
    await load();
  }

  if (error && !build) return <ErrorText error={error} />;
  if (!build) return <p className="muted">불러오는 중…</p>;

  const isOwner = user?.id === build.userId;
  const current = build.reviews.filter((r) => r.valid && r.buildVersion === build.version);
  const invalidCount = build.reviews.filter((r) => !r.valid).length;

  return (
    <>
      <h2>{build.title} <StatusBadge status={build.status} /></h2>
      <p className="muted">
        {build.author} · v{build.version} · {won(build.totalPrice)} · 승인 {build.approvals}/{build.requiredApprovals}
      </p>
      {build.status === 'HIDDEN' && <p className="error">숨김 사유: {build.hiddenReason}</p>}

      <section className="box">
        <table>
          <thead><tr><th>종류</th><th>부품</th><th>수량</th><th>가격</th></tr></thead>
          <tbody>
            {build.items.map((i) => (
              <tr key={i.category}>
                <td>{CATEGORY_LABEL[i.category]}</td>
                <td>{i.part.brand} {i.part.name}{i.part.active ? '' : ' (판매 중지)'}</td>
                <td>{i.quantity}</td>
                <td>{won(i.part.price * i.quantity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {build.items.length === 0 && <p className="muted">담긴 부품이 없습니다.</p>}
      </section>

      <section className="box">
        <h3>호환 검사</h3>
        <CompatPanel results={build.compat.results} />
      </section>

      {isOwner && build.status !== 'HIDDEN' && (
        <div className="row">
          <Link to={`/builds/${id}/edit`}>편집</Link>
          {build.status === 'DRAFT' && (
            <button className="primary" onClick={() => act(() => api('POST', `/api/builds/${id}/publish`))}>공개</button>
          )}
        </div>
      )}
      {failedRules && (
        <section className="box">
          <h3>공개할 수 없습니다 — 실패한 규칙</h3>
          <CompatPanel results={failedRules} onlyFailed />
        </section>
      )}
      <ErrorText error={error} />

      <section className="box">
        <h3>리뷰 (현재 v{build.version})</h3>
        {current.length === 0 && <p className="muted">아직 리뷰가 없습니다.</p>}
        <ul>
          {current.map((r) => <li key={r.id}>{r.reviewer}: {r.verdict === 'APPROVE' ? '승인' : '이의'} {r.comment && `— ${r.comment}`}</li>)}
        </ul>
        {invalidCount > 0 && <p className="muted">이전 버전에서 무효가 된 리뷰 {invalidCount}건</p>}

        {user?.role === 'REVIEWER' && !isOwner && build.status === 'PUBLISHED' && (
          <form onSubmit={(e) => {
            e.preventDefault();
            // buildVersion을 같이 보내 오래된 화면에서의 검토를 서버가 막게 한다 (BR-08)
            act(() => api('POST', `/api/builds/${id}/reviews`, { verdict, comment, buildVersion: build.version }));
          }}>
            <div className="row">
              <select value={verdict} onChange={(e) => setVerdict(e.target.value)}>
                <option value="APPROVE">승인</option>
                <option value="OBJECT">이의</option>
              </select>
              <input value={comment} maxLength={300} placeholder="의견 (이의는 5자 이상 필수)" onChange={(e) => setComment(e.target.value)} />
              <button className="primary">검토 저장</button>
            </div>
          </form>
        )}
      </section>

      {user?.role === 'ADMIN' && build.status !== 'HIDDEN' && (
        <section className="box">
          <h3>숨김 (관리자)</h3>
          <form className="row" onSubmit={(e) => { e.preventDefault(); act(() => api('POST', `/api/builds/${id}/hide`, { reason })); }}>
            <input value={reason} maxLength={200} placeholder="사유 (5~200자)" onChange={(e) => setReason(e.target.value)} />
            <button className="danger">숨김</button>
          </form>
        </section>
      )}

      {history && (
        <section className="box">
          <h3>이력</h3>
          <table>
            <thead><tr><th>#</th><th>행위</th><th>상태</th><th>v</th><th>행위자</th><th>비고</th><th>시각(UTC)</th></tr></thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td>{h.id}</td><td>{h.action}</td><td>{h.fromStatus ?? '—'} → {h.toStatus}</td>
                  <td>{h.version}</td><td>{h.actor}</td><td>{h.note}</td><td>{h.createdAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
