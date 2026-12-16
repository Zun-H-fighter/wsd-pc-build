import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { CATEGORIES, CATEGORY_LABEL, ErrorText, won } from '../components/Common.jsx';

// 종류별 스펙 입력칸 (서버 validate.js의 SPEC_FIELDS와 같은 구성)
const FIELDS = {
  CPU: [['socket', 'text'], ['power_w', 'number']],
  MB: [['socket', 'text'], ['memory_type', ['DDR4', 'DDR5']], ['memory_slots', 'number'], ['form_factor', ['ITX', 'mATX', 'ATX']]],
  RAM: [['memory_type', ['DDR4', 'DDR5']]],
  GPU: [['length_mm', 'number'], ['power_w', 'number']],
  PSU: [['power_w', 'number']],
  CASE: [['form_factor', ['ITX', 'mATX', 'ATX']], ['length_mm', 'number']],
};

export default function AdminParts() {
  const { user } = useAuth();
  const [category, setCategory] = useState('CPU');
  const [parts, setParts] = useState([]);
  const [form, setForm] = useState({});
  const [error, setError] = useState(null);

  const load = () => api('GET', `/api/parts?category=${category}&all=1`).then(setParts).catch(setError);
  useEffect(() => { if (user?.role === 'ADMIN') { load(); setForm({}); } }, [category, user]);

  if (user?.role !== 'ADMIN') return <p className="error">관리자만 볼 수 있습니다.</p>;

  async function toggle(p) {
    setError(null);
    try { await api('PATCH', `/api/parts/${p.id}`, { active: !p.active }); await load(); } catch (err) { setError(err); }
  }
  async function create(e) {
    e.preventDefault();
    setError(null);
    const body = { category, name: form.name ?? '', brand: form.brand ?? '', price: Number(form.price) };
    for (const [f, kind] of FIELDS[category]) body[f] = kind === 'number' ? Number(form[f]) : form[f];
    try { await api('POST', '/api/parts', body); setForm({}); await load(); } catch (err) { setError(err); }
  }
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <>
      <h2>부품 관리</h2>
      <div className="tabs">
        {CATEGORIES.map((c) => (
          <button key={c} className={c === category ? 'active' : ''} onClick={() => setCategory(c)}>{CATEGORY_LABEL[c]}</button>
        ))}
      </div>
      <ErrorText error={error} />
      <table>
        <thead><tr><th>이름</th><th>브랜드</th><th>가격</th><th>스펙</th><th>상태</th></tr></thead>
        <tbody>
          {parts.map((p) => (
            <tr key={p.id}>
              <td>{p.name}</td><td>{p.brand}</td><td>{won(p.price)}</td>
              <td className="muted">{FIELDS[category].map(([f]) => `${f}=${p[f]}`).join(' ')}</td>
              <td><button onClick={() => toggle(p)}>{p.active ? '판매 중 → 중지' : '판매 중지 → 재개'}</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <section className="box">
        <h3>{CATEGORY_LABEL[category]} 등록</h3>
        <form onSubmit={create}>
          <div className="row">
            <input placeholder="이름" value={form.name ?? ''} onChange={set('name')} />
            <input placeholder="브랜드" value={form.brand ?? ''} onChange={set('brand')} />
            <input type="number" placeholder="가격" value={form.price ?? ''} onChange={set('price')} />
          </div>
          <div className="row">
            {FIELDS[category].map(([f, kind]) => Array.isArray(kind) ? (
              <select key={f} value={form[f] ?? ''} onChange={set(f)}>
                <option value="">{f}</option>
                {kind.map((o) => <option key={o}>{o}</option>)}
              </select>
            ) : (
              <input key={f} type={kind} placeholder={f} value={form[f] ?? ''} onChange={set(f)} />
            ))}
          </div>
          <button className="primary">등록</button>
        </form>
      </section>
    </>
  );
}
