import { Link } from 'react-router-dom';

export const STATUS_LABEL = { DRAFT: '작성 중', PUBLISHED: '공개', VERIFIED: '인증', HIDDEN: '숨김' };
export const CATEGORY_LABEL = { CPU: 'CPU', MB: '메인보드', RAM: '메모리', GPU: '그래픽카드', PSU: '파워', CASE: '케이스' };
export const CATEGORIES = Object.keys(CATEGORY_LABEL);
export const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;

export const StatusBadge = ({ status }) => <span className={`badge ${status}`}>{STATUS_LABEL[status]}</span>;
export const ErrorText = ({ error }) => (error ? <p className="error" role="alert">{error.message ?? String(error)}</p> : null);

// 호환 규칙 8개: 통과 ● / 실패 ✕ / 판정 불가 ○
export function CompatPanel({ results, onlyFailed = false }) {
  const shown = onlyFailed ? results.filter((r) => r.ok === false) : results;
  return (
    <ul className="compat">
      {shown.map((r) => (
        <li key={r.rule} className={r.ok === true ? 'ok' : r.ok === false ? 'fail' : 'na'}>
          <b>{r.ok === true ? '●' : r.ok === false ? '✕' : '○'} {r.rule}</b> {r.title} — {r.message}
        </li>
      ))}
    </ul>
  );
}

export function BuildCard({ b }) {
  return (
    <li className="card">
      <Link to={`/builds/${b.id}`}><b>{b.title}</b></Link> <StatusBadge status={b.status} />
      <div className="muted">
        {b.author} · {won(b.totalPrice)} · 승인 {b.approvals}/{b.requiredApprovals}
      </div>
    </li>
  );
}
