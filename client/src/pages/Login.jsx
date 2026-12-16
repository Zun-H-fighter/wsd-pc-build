import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../AuthContext.jsx';
import { ErrorText } from '../components/Common.jsx';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [tab, setTab] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [info, setInfo] = useState('');

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setInfo('');
    try {
      if (tab === 'signup') {
        await api('POST', '/api/auth/signup', { username, password });
        setInfo('가입했습니다. 이제 로그인하세요.');
        setTab('login');
        return;
      }
      await login(username, password);
      navigate('/');
    } catch (err) {
      setError(err); // 서버 에러 메시지를 그대로 보여 준다
    }
  }

  return (
    <section className="box" style={{ maxWidth: 380 }}>
      <div className="tabs">
        <button className={tab === 'login' ? 'active' : ''} onClick={() => setTab('login')}>로그인</button>
        <button className={tab === 'signup' ? 'active' : ''} onClick={() => setTab('signup')}>가입</button>
      </div>
      <form onSubmit={submit}>
        <div className="row"><input placeholder="아이디 (영소문자·숫자·_ 4~20자)" value={username} onChange={(e) => setUsername(e.target.value)} /></div>
        <div className="row"><input type="password" placeholder="비밀번호 (8~64자)" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
        <button className="primary">{tab === 'login' ? '로그인' : '가입'}</button>
      </form>
      {info && <p>{info}</p>}
      <ErrorText error={error} />
    </section>
  );
}
