import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { BuildCard, ErrorText } from '../components/Common.jsx';

// 필터·검색·페이지는 URL 쿼리에 둔다 (새로고침·뒤로가기에도 유지)
export default function Home() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const search = params.get('search') ?? '';
  const page = Number(params.get('page') ?? 1);
  const [searchInput, setSearchInput] = useState(search);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const q = new URLSearchParams();
    if (status) q.set('status', status);
    if (search) q.set('search', search);
    q.set('page', String(page));
    api('GET', `/api/builds?${q}`).then((d) => { setData(d); setError(null); }).catch(setError);
  }, [status, search, page]);

  const update = (changes) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) (v ? next.set(k, v) : next.delete(k));
    setParams(next);
  };
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <h2>공개 견적</h2>
      <div className="row">
        <select value={status} onChange={(e) => update({ status: e.target.value, page: '' })}>
          <option value="">전체</option>
          <option value="VERIFIED">인증 견적</option>
          <option value="PUBLISHED">공개 견적</option>
        </select>
        <form onSubmit={(e) => { e.preventDefault(); update({ search: searchInput.trim(), page: '' }); }}>
          <input value={searchInput} maxLength={50} placeholder="제목 검색" onChange={(e) => setSearchInput(e.target.value)} />
          <button>검색</button>
        </form>
      </div>
      <ErrorText error={error} />
      {data && (
        <>
          <ul className="list">{data.items.map((b) => <BuildCard key={b.id} b={b} />)}</ul>
          {data.items.length === 0 && <p className="muted">조건에 맞는 견적이 없습니다.</p>}
          <div className="row">
            <button disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>이전</button>
            <span>{page} / {lastPage} (총 {data.total}건)</span>
            <button disabled={page >= lastPage} onClick={() => update({ page: String(page + 1) })}>다음</button>
          </div>
        </>
      )}
    </>
  );
}
