import {
  Menu,
  X,
  LayoutDashboard,
  ShieldCheck,
  Calculator,
  Files,
  ListChecks,
  Wallet,
  Receipt,
  Bell,
  CloudSun,
  MapPin,
  UserRound,
  ScrollText,
  Radio,
  CloudLightning,
  SlidersHorizontal,
  LogOut,
  type LucideIcon,
} from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useQueryClient, useMutation } from '@tanstack/react-query';
import { Link, Navigate, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { api, ApiProblem, errorText } from '../api';
import {
  landingFor,
  switchSession,
  useSession,
  type User,
} from '../account/session';
import { Button } from '../ui';
import { adminFeatures, workerFeatures } from './routes';

const icons: Record<string, LucideIcon> = {
  plans: ShieldCheck,
  'benefit-calculator': Calculator,
  policies: Files,
  explanations: ListChecks,
  payouts: Wallet,
  transactions: Receipt,
  notifications: Bell,
  conditions: MapPin,
  forecast: CloudSun,
  profile: UserRound,
  workers: UserRound,
  audit: ScrollText,
  simulator: CloudLightning,
  events: Radio,
  'weekly-pricing': SlidersHorizontal,
};

export default function PortalLayout({ role }: { role: User['role'] }) {
  const toggle = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const me = useSession(),
    q = useQueryClient(),
    navigate = useNavigate(),
    seen = useRef<string | undefined>(undefined);
  const id = me.data?.id;
  useEffect(() => {
    // Also discard another principal's data if an external sign-in changes the cookie.
    if (seen.current !== undefined && seen.current !== id)
      q.removeQueries({ predicate: (k) => k.queryKey[0] !== 'session' });
    seen.current = id;
  }, [id, q]);
  async function finishLogout() {
    await switchSession(q, null);
    navigate('/login', { replace: true });
  }
  const signout = useMutation({
    mutationFn: () => api('/auth/logout', { method: 'POST', data: {} }),
    onSuccess: finishLogout,
    onError: async (error) => {
      if (error instanceof ApiProblem && error.status === 401)
        await finishLogout();
    },
  });
  if (me.isPending)
    return (
      <main id="main-content" className="zc-account">
        <p role="status">Checking your session…</p>
      </main>
    );
  if (me.isError)
    return (
      <main id="main-content" className="zc-account zc-panel-body">
        <h1>Account unavailable</h1>
        <p role="alert">{errorText(me.error)}</p>
        <Button
          type="button"
          onClick={() => void me.refetch()}
          disabled={me.isFetching}
        >
          Try again
        </Button>
      </main>
    );
  if (!me.data)
    return <Navigate to="/login" replace state={{ expired: true }} />;
  if (me.data.role !== role)
    return <Navigate to={landingFor(me.data)} replace />;
  const user = me.data,
    base = `/${role}`,
    features = role === 'worker' ? workerFeatures : adminFeatures;
  return (
    <div className="zc-workspace">
      <aside
        className="zc-rail"
        data-expanded={expanded}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && expanded) {
            setExpanded(false);
            toggle.current?.focus();
          }
        }}
      >
        <button
          type="button"
          ref={toggle}
          className="zc-menu-toggle"
          aria-controls="portal-links"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {role === 'worker' ? 'Worker portal' : 'Operator desk'}
          <span>
            {expanded ? 'Close' : 'Menu'}
            {expanded ? <X size={19} /> : <Menu size={19} />}
          </span>
        </button>
        <div className="zc-rail-title">
          {role === 'admin' ? 'Operator desk' : 'Worker portal'}
        </div>
        <nav
          id="portal-links"
          onClick={(e) => {
            if (
              e.ctrlKey ||
              e.metaKey ||
              e.shiftKey ||
              !(e.target instanceof Element)
            )
              return;
            if (e.target.closest('a')) {
              setExpanded(false);
              requestAnimationFrame(() =>
                document.getElementById('main-content')?.focus(),
              );
            }
          }}
          aria-label={
            role === 'admin' ? 'Operator navigation' : 'Worker navigation'
          }
        >
          <NavLink end to={base}>
            <LayoutDashboard size={18} aria-hidden /> Overview
          </NavLink>
          {features
            .filter((f) => f.nav !== false)
            .map((f) => {
              const Icon = icons[f.path] ?? Files;
              return (
                <NavLink key={f.path} to={`${base}/${f.path}`}>
                  {' '}
                  <Icon size={18} aria-hidden />
                  {f.label}
                </NavLink>
              );
            })}
        </nav>
        <div className="zc-identity">
          <p>{user.displayName}</p>
          <small>{user.email}</small>
          <Link
            className="zc-inline-link"
            to={base + '/security'}
            onClick={() => setExpanded(false)}
          >
            Account security
          </Link>
          <Button
            type="button"
            onClick={() => signout.mutate()}
            disabled={signout.isPending}
          >
            <LogOut size={16} aria-hidden />{' '}
            {signout.isPending ? 'Signing out…' : 'Sign out'}
          </Button>
          {signout.isError && (
            <p role="alert" className="zc-issue">
              {errorText(signout.error)}
            </p>
          )}
        </div>
      </aside>
      <main
        tabIndex={-1}
        className="zc-work-body"
        id="main-content"
        key={user.id}
      >
        <Suspense fallback={<p role="status">Loading workspace…</p>}>
          <Outlet context={user} />
        </Suspense>
        <footer className="zc-work-footer">
          <span>No real money is collected or paid.</span>
          <a href="/guide.html">Worker guide · हिन्दी · తెలుగు</a>
          <Link to="/status">Service status</Link>
        </footer>
      </main>
      {role === 'worker' && !expanded && (
        <nav aria-label="Quick access" className="zc-quick">
          {(
            [
              ['', LayoutDashboard, 'Home'],
              ['/policies', ShieldCheck, 'Cover'],
              ['/forecast', CloudSun, 'Weather'],
              ['/payouts', Wallet, 'Payouts'],
            ] as const
          ).map(([path, Icon, label]) => (
            <NavLink
              key={path}
              end
              to={base + path}
              onClick={() => window.scrollTo(0, 0)}
            >
              <Icon size={19} aria-hidden />
              {label}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}
