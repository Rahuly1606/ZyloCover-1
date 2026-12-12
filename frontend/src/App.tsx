import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Link,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import Public from './Public';
import AuthPage from './account/AuthPage';
import { switchSession } from './account/session';
import PortalLayout from './portal/Layout';
import Home from './portal/Home';
import StatusPage from './portal/StatusPage';
import { workerFeatures, adminFeatures } from './portal/routes';
import './portal.css';

function Header() {
  const path = useLocation().pathname;
  const showLogin = path === '/' || path === '/status';
  return (
    <header className="zc-global">
      <div className="zc-global-inner">
        <Link className="zc-brand" aria-label="ZyloCover home" to="/">
          <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
            <path
              d="M3 5h20L6 21h19"
              fill="none"
              stroke="currentColor"
              strokeWidth="4"
              strokeLinejoin="round"
            />
            <circle cx="4" cy="5" r="3.1" fill="var(--zc-sprout,#78d0b8)" />
            <circle cx="24" cy="21" r="3.1" fill="var(--zc-sprout,#78d0b8)" />
          </svg>
          <span>ZyloCover</span>
        </Link>
        <div className="zc-global-tools">
          <span className="zc-sim">Simulated prototype</span>
          {showLogin && (
            <Link className="zc-head-link" to="/login">
              Sign in
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}
function SessionEvents() {
  const q = useQueryClient(),
    navigate = useNavigate();
  useEffect(() => {
    const expired = () => {
      void switchSession(q, null).then(() =>
        navigate('/login', { replace: true, state: { expired: true } }),
      );
    };
    window.addEventListener('zylo:session-expired', expired);
    return () => window.removeEventListener('zylo:session-expired', expired);
  }, [q, navigate]);
  return null;
}
function NotFound() {
  return (
    <main className="zc-account zc-panel-body" id="main-content">
      <h1>Page not found</h1>
      <p className="zc-lead">There’s no ZyloCover page at this address.</p>
      <Link to="/" className="zc-inline-link">
        Return home
      </Link>
    </main>
  );
}
export default function App() {
  return (
    <>
      <a className="zc-skip" href="#main-content">
        Skip to content
      </a>
      <Header />
      <SessionEvents />
      <Routes>
        <Route
          path="/"
          element={
            <div id="main-content">
              <Public />
            </div>
          }
        />
        <Route path="/status" element={<StatusPage />} />
        <Route path="/login" element={<AuthPage key="login" mode="login" />} />
        <Route
          path="/register"
          element={<AuthPage key="register" mode="register" />}
        />
        <Route path="/worker" element={<PortalLayout role="worker" />}>
          <Route index element={<Home />} />
          {workerFeatures.map(({ path, Component }) => (
            <Route key={path} path={path} element={<Component />} />
          ))}
        </Route>
        <Route path="/admin" element={<PortalLayout role="admin" />}>
          <Route index element={<Home />} />
          {adminFeatures.map(({ path, Component }) => (
            <Route key={path} path={path} element={<Component />} />
          ))}
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  );
}
