import { Link, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './AuthContext.jsx';
import AdminParts from './pages/AdminParts.jsx';
import AdminUsers from './pages/AdminUsers.jsx';
import Detail from './pages/Detail.jsx';
import Editor from './pages/Editor.jsx';
import Home from './pages/Home.jsx';
import Login from './pages/Login.jsx';
import Mine from './pages/Mine.jsx';

function Nav() {
  const { user, logout } = useAuth();
  return (
    <nav>
      <Link to="/" className="brand">PC 견적 커뮤니티</Link>
      {user && <Link to="/mine">내 견적</Link>}
      {user?.role === 'ADMIN' && <Link to="/admin/parts">부품 관리</Link>}
      {user?.role === 'ADMIN' && <Link to="/admin/users">회원 관리</Link>}
      <span className="spacer" />
      {user ? (
        <>
          <span>{user.username} ({user.role})</span>
          <button onClick={logout}>로그아웃</button>
        </>
      ) : (
        <Link to="/login">로그인</Link>
      )}
    </nav>
  );
}

function Shell() {
  const { ready } = useAuth();
  if (!ready) return <p className="muted">불러오는 중…</p>;
  return (
    <>
      <Nav />
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/mine" element={<Mine />} />
          <Route path="/builds/:id/edit" element={<Editor />} />
          <Route path="/builds/:id" element={<Detail />} />
          <Route path="/admin/parts" element={<AdminParts />} />
          <Route path="/admin/users" element={<AdminUsers />} />
          <Route path="*" element={<p>없는 페이지입니다.</p>} />
        </Routes>
      </main>
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}
