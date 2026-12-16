import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { CATEGORIES, CATEGORY_LABEL, CompatPanel, ErrorText, StatusBadge, won } from '../components/Common.jsx';

export default function Editor() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [build, setBuild] = useState(null);
  const [parts, setParts] = useState([]);
  const [sel, setSel] = useState({}); // { CPU: { partId, quantity } }
  const [compat, setCompat] = useState(null);
  const [error, setError] = useState(null);
  const requestNo = useRef(0);

  useEffect(() => {
    if (!user) return;
    Promise.all([api('GET', `/api/builds/${id}`), api('GET', '/api/parts')]).then(([b, p]) => {
      setBuild(b);
      setParts(p);
      setSel(Object.fromEntries(b.items.map((i) => [i.category, { partId: i.part.id, quantity: i.quantity }])));
    }).catch(setError);
  }, [id, user]);

  const items = CATEGORIES.filter((c) => sel[c]).map((c) => ({ category: c, partId: sel[c].partId, quantity: sel[c].quantity }));

  // 선택이 바뀔 때마다 250ms 디바운스로 호환 검사 (늦게 도착한 옛 응답은 버린다)
  useEffect(() => {
    if (!build) return undefined;
    const timer = setTimeout(() => {
      const no = ++requestNo.current;
      api('POST', '/api/compat/check', { items }).then((r) => { if (no === requestNo.current) setCompat(r); }).catch(setError);
    }, 250);
    return () => clearTimeout(timer);
  }, [build, JSON.stringify(items)]);

  if (!user) return <p>로그인이 필요합니다. <Link to="/login">로그인</Link></p>;
  if (error && !build) return <ErrorText error={error} />;
  if (!build) return <p className="muted">불러오는 중…</p>;
  if (build.userId !== user.id) return <p className="error">작성자만 편집할 수 있습니다.</p>;
  if (build.status === 'HIDDEN') return <p className="error">숨김 처리된 견적은 편집할 수 없습니다.</p>;

  const partById = new Map(parts.map((p) => [p.id, p]));
  // 이미 담긴 판매 중지 부품도 선택지에 남긴다 (BR-03)
  const existing = new Map(build.items.map((i) => [i.part.id, i.part]));
  const optionsFor = (c) => {
    const list = parts.filter((p) => p.category === c);
    const kept = build.items.find((i) => i.category === c)?.part;
    return kept && !partById.has(kept.id) ? [kept, ...list] : list;
  };
  const price = (partId) => (partById.get(partId) ?? existing.get(partId))?.price ?? 0;
  const total = items.reduce((sum, i) => sum + price(i.partId) * i.quantity, 0);

  const choose = (c, value) => setSel((s) => {
    const next = { ...s };
    if (value) next[c] = { partId: Number(value), quantity: s[c]?.quantity ?? 1 }; else delete next[c];
    return next;
  });

  async function save() {
    setError(null);
    // 공개·인증 견적은 저장하면 DRAFT로 돌아가고 기존 리뷰가 무효가 된다
    if ((build.status === 'PUBLISHED' || build.status === 'VERIFIED')
      && !window.confirm('저장하면 DRAFT로 돌아가고 기존 리뷰가 모두 무효가 됩니다. 계속할까요?')) return;
    try {
      await api('PUT', `/api/builds/${id}/parts`, { items });
      navigate(`/builds/${id}`);
    } catch (err) { setError(err); }
  }

  return (
    <>
      <h2>{build.title} <StatusBadge status={build.status} /></h2>
      <section className="box">
        {CATEGORIES.map((c) => (
          <div className="row" key={c}>
            <label style={{ width: 80 }}>{CATEGORY_LABEL[c]}</label>
            <select value={sel[c]?.partId ?? ''} onChange={(e) => choose(c, e.target.value)}>
              <option value="">선택 안 함</option>
              {optionsFor(c).map((p) => (
                <option key={p.id} value={p.id}>{p.brand} {p.name} — {won(p.price)}{p.active ? '' : ' (판매 중지)'}</option>
              ))}
            </select>
            {c === 'RAM' && sel.RAM && (
              <select value={sel.RAM.quantity} onChange={(e) => setSel((s) => ({ ...s, RAM: { ...s.RAM, quantity: Number(e.target.value) } }))}>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n} value={n}>{n}장</option>)}
              </select>
            )}
          </div>
        ))}
        <p><b>총액 {won(total)}</b></p>
      </section>
      <section className="box">
        <h3>호환 검사</h3>
        {compat ? <CompatPanel results={compat.results} /> : <p className="muted">검사 중…</p>}
      </section>
      <ErrorText error={error} />
      <div className="row">
        <button className="primary" onClick={save}>저장</button>
        <Link to={`/builds/${id}`}>취소</Link>
      </div>
    </>
  );
}
